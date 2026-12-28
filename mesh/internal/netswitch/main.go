// Command netswitch measures how long the Dreamshift network's client is cut off when the device changes networks
// (Wi-Fi to mobile data and back), for the ways a phone app can react: not at all, telling the running node
// (meshclient.Node.NetworkChanged) or stopping and starting the node. scripts/mesh-netswitch.sh builds the networks
// (network namespaces, a router that changes the device's public address like a switch from Wi-Fi to mobile data)
// and runs it; nothing here touches the machine's own network.
//
//	netswitch server -control URL -keyfile F -cert C -key K -listen IP   the relay (DERP) and the Dreamshift server's node
//	netswitch client -control URL -keyfile F                             a phone: the node, its proxy, a probe every 200 ms
//
// The client reads commands on stdin: "mark <label>" (a switch happened now), "inject", "restart", "quit". It prints
// one JSON line per probe and per command, which the script reads.
package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/dreamshiftdev/dreamshift/mesh/meshclient"
	"tailscale.com/derp/derpserver"
	"tailscale.com/tsnet"
	"tailscale.com/types/key"
)

func main() {
	if len(os.Args) < 2 {
		log.Fatal("usage: netswitch server|client …")
	}
	switch os.Args[1] {
	case "server":
		server(os.Args[2:])
	case "client":
		client(os.Args[2:])
	default:
		log.Fatalf("unknown role %q", os.Args[1])
	}
}

func readKey(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		log.Fatal(err)
	}
	return strings.TrimSpace(string(b))
}

func server(args []string) {
	fs := flag.NewFlagSet("server", flag.ExitOnError)
	control := fs.String("control", "", "")
	keyfile := fs.String("keyfile", "", "")
	cert := fs.String("cert", "", "")
	tlsKey := fs.String("key", "", "")
	listen := fs.String("listen", "", "")
	dir := fs.String("dir", "", "")
	fs.Parse(args)

	d := derpserver.New(key.NewNode(), func(string, ...any) {})
	go func() {
		srv := &http.Server{Addr: net.JoinHostPort(*listen, "8443"), Handler: derpserver.Handler(d), ErrorLog: log.New(io.Discard, "", 0)}
		log.Fatal(srv.ListenAndServeTLS(*cert, *tlsKey))
	}()

	ts := &tsnet.Server{Dir: *dir, Hostname: "taskdesk", ControlURL: *control, AuthKey: readKey(*keyfile), Logf: func(string, ...any) {}}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	if _, err := ts.Up(ctx); err != nil {
		log.Fatal(err)
	}
	cancel()
	ln, err := ts.Listen("tcp", ":80")
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println("ready")
	log.Fatal(http.Serve(ln, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "ok")
	})))
}

type line struct {
	T     float64 `json:"t"` // seconds since start
	Kind  string  `json:"kind"`
	OK    bool    `json:"ok,omitempty"`
	MS    int64   `json:"ms,omitempty"`
	Error string  `json:"error,omitempty"`
	Label string  `json:"label,omitempty"`
}

func client(args []string) {
	fs := flag.NewFlagSet("client", flag.ExitOnError)
	control := fs.String("control", "", "")
	keyfile := fs.String("keyfile", "", "")
	dir := fs.String("dir", "", "")
	fs.Parse(args)

	start := time.Now()
	var outMu sync.Mutex
	out := json.NewEncoder(os.Stdout)
	emit := func(l line) {
		l.T = time.Since(start).Seconds()
		outMu.Lock()
		out.Encode(l)
		outMu.Unlock()
	}

	cfg := meshclient.Config{ControlURL: *control, AuthKey: readKey(*keyfile), StateDir: *dir, Hostname: "phone", Target: "taskdesk.mesh.internal:80"}
	var mu sync.Mutex
	node, err := meshclient.Start(context.Background(), cfg)
	if err != nil {
		log.Fatal(err)
	}
	emit(line{Kind: "up"})

	// The app's own HTTP client: like the phone apps, a fresh request every probe with a short timeout.
	hc := &http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{TLSClientConfig: &tls.Config{}, MaxIdleConnsPerHost: 4}}
	go func() {
		for {
			mu.Lock()
			n := node
			mu.Unlock()
			t0 := time.Now()
			ok, msg := false, ""
			if n == nil {
				msg = "node stopped"
			} else {
				req, _ := http.NewRequest("GET", "http://"+n.Addr+"/", nil)
				req.Header.Set(meshclient.SecretName, n.Secret)
				res, err := hc.Do(req)
				if err != nil {
					msg = err.Error()
				} else {
					b, _ := io.ReadAll(res.Body)
					res.Body.Close()
					ok = res.StatusCode == 200 && string(b) == "ok"
					if !ok {
						msg = fmt.Sprintf("%d %s", res.StatusCode, strings.TrimSpace(string(b)))
					}
				}
			}
			emit(line{Kind: "probe", OK: ok, MS: time.Since(t0).Milliseconds(), Error: msg})
			if d := 200*time.Millisecond - time.Since(t0); d > 0 {
				time.Sleep(d)
			}
		}
	}()

	sc := bufio.NewScanner(os.Stdin)
	for sc.Scan() {
		cmd, arg, _ := strings.Cut(strings.TrimSpace(sc.Text()), " ")
		switch cmd {
		case "mark":
			emit(line{Kind: "mark", Label: arg})
		case "inject":
			mu.Lock()
			n := node
			mu.Unlock()
			n.NetworkChanged(arg, "")
			emit(line{Kind: "inject"})
		case "restart":
			// What the apps do today: stop the node, start it again (new port and secret).
			mu.Lock()
			old := node
			node = nil
			mu.Unlock()
			old.Close()
			cfg.AuthKey = ""
			n, err := meshclient.Start(context.Background(), cfg)
			if err != nil {
				emit(line{Kind: "restart", Error: err.Error()})
				continue
			}
			mu.Lock()
			node = n
			mu.Unlock()
			emit(line{Kind: "restart"})
		case "quit":
			return
		}
	}
}
