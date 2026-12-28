// taskdesk-net: the Dreamshift network for the desktop app (Mac, Windows, Linux). The app starts it as a child process:
//
//	taskdesk-net --control https://mesh.example.com --state <dir> --target taskdesk.mesh.internal:80 \
//	  --hostname <device> [--ssh-listen 127.0.0.1:0] [--ssh-target taskdesk.mesh.internal:22] [--authkey-stdin]
//	taskdesk-net --control https://mesh.example.com --state <dir> --logout   (the node in <dir> leaves the network)
//
// The join key (first start only) comes on stdin, never on the command line (ps shows it). Once the node is up it
// prints one JSON line on stdout: {"listen":"127.0.0.1:<port>","secret":"<hex>","ip":"100.x.y.z"} (plus "ssh" when
// --ssh-listen is set); the app then loads http://127.0.0.1:<port>/?taskdesk-net=<secret> (and sends the secret as the
// X-Taskdesk-Net header on its own calls). It runs until stdin closes or the process gets a signal, so it ends with
// the app.
//
// It opens no socket that others could reach: only the loopback proxy (and optional loopback SSH forward) and
// connections out (the control server, the relay). Build it with the tags in ./build-tags
// (go build -tags "$(cat cmd/taskdesk-net/build-tags)"): no UDP of its own (all traffic to the server goes through the
// server's relay, DERP, which runs on the server itself, so the path is the same), no port mapping (UPnP/NAT-PMP
// probes) and no peer API listener (tsnet's would listen on all interfaces). A socket on all interfaces is what makes
// Windows' firewall ask about the helper, and it asked again after every update because the rule is per path and
// Squirrel puts each version in its own folder (#1165). Started from a build without those tags it stops with an error,
// so no build leaves them out unnoticed.
//
// TCP pipe mode (for SSH ProxyCommand when not using the desktop app's local SSH forward):
//
//	taskdesk-net nc --control https://mesh.example.com --state <dir> --target taskdesk.mesh.internal:22 [--hostname <device>]
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/dreamshiftdev/dreamshift/mesh/meshclient"
	"tailscale.com/feature/buildfeatures"
)

// listensOutside reports what of the node would listen beyond loopback in this build (empty with ./build-tags).
func listensOutside() []string {
	var out []string
	if buildfeatures.HasUDPTransport {
		out = append(out, "UDP (ts_omit_udptransport)")
	}
	if buildfeatures.HasPortMapper {
		out = append(out, "port mapping (ts_omit_portmapper)")
	}
	if buildfeatures.HasPeerAPIServer {
		out = append(out, "peer API (ts_omit_peerapiserver)")
	}
	return out
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "nc" {
		runNC(os.Args[2:])
		return
	}
	control := flag.String("control", "", "the server's mesh control URL (https)")
	state := flag.String("state", "", "folder for this node's keys")
	target := flag.String("target", "", "the Dreamshift server on the mesh, host:port")
	hostname := flag.String("hostname", "", "this device's name on the mesh")
	listen := flag.String("listen", "127.0.0.1:0", "local proxy address (loopback)")
	sshListen := flag.String("ssh-listen", "", "optional local TCP forward for SSH (loopback, e.g. 127.0.0.1:0)")
	sshTarget := flag.String("ssh-target", "", "optional SSH target on the mesh (default: target's host on port 22)")
	keyStdin := flag.Bool("authkey-stdin", false, "read the one-time join key from the first line of stdin")
	verbose := flag.Bool("v", false, "log the node's own messages to stderr")
	logout := flag.Bool("logout", false, "take the node in --state off the network (before a new join) and exit")
	flag.Parse()
	if open := listensOutside(); len(open) > 0 {
		fmt.Fprintf(os.Stderr, "taskdesk-net: built without the tags of cmd/taskdesk-net/build-tags, it would listen outside loopback: %s\n", strings.Join(open, ", "))
		os.Exit(2)
	}

	if *logout {
		// The app's Change Server / a new invite link: the node this computer had on that network leaves it before the
		// new one joins in a fresh folder (meshclient.Logout, #1112). Prints "logged out" on success.
		logf := func(string, ...any) {}
		if *verbose {
			logf = log.Printf
		}
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if err := meshclient.Logout(ctx, meshclient.Config{ControlURL: *control, StateDir: *state, Hostname: *hostname, Logf: logf}); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		fmt.Println("logged out")
		return
	}

	in := bufio.NewReader(os.Stdin)
	key := ""
	if *keyStdin {
		line, err := in.ReadString('\n')
		if err != nil && err != io.EOF {
			log.Fatalf("reading the join key: %v", err)
		}
		key = strings.TrimSpace(line)
	}
	logf := func(string, ...any) {}
	if *verbose {
		logf = log.Printf
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	// End with the app: stdin closes when the parent lets go or goes away. Watched from the start, also while the node
	// still comes up: a helper that kept connecting after its app quit held its port and node, and the app that
	// started again found the port taken and started yet again.
	go func() {
		io.Copy(io.Discard, in)
		stop()
	}()
	n, err := meshclient.Start(ctx, meshclient.Config{
		ControlURL: *control, AuthKey: key, StateDir: *state, Hostname: *hostname, Target: *target, Listen: *listen,
		SSHListen: *sshListen, SSHTarget: *sshTarget, Logf: logf,
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	defer n.Close()
	ready := map[string]string{"listen": n.Addr, "secret": n.Secret, "ip": n.IP()}
	if n.SSHAddr != "" {
		ready["ssh"] = n.SSHAddr
	}
	out, _ := json.Marshal(ready)
	fmt.Println(string(out))
	<-ctx.Done()
}

func runNC(args []string) {
	fs := flag.NewFlagSet("nc", flag.ExitOnError)
	control := fs.String("control", "", "the server's mesh control URL (https)")
	state := fs.String("state", "", "folder for this node's keys")
	target := fs.String("target", "", "the server on the mesh, host:port (or pass <host> <port> as arguments)")
	hostname := fs.String("hostname", "", "this device's name on the mesh")
	verbose := fs.Bool("v", false, "log the node's own messages to stderr")
	_ = fs.Parse(args)
	if open := listensOutside(); len(open) > 0 {
		fmt.Fprintf(os.Stderr, "taskdesk-net: built without the tags of cmd/taskdesk-net/build-tags, it would listen outside loopback: %s\n", strings.Join(open, ", "))
		os.Exit(2)
	}
	t := *target
	if t == "" && fs.NArg() == 2 {
		t = fs.Arg(0) + ":" + fs.Arg(1)
	}
	logf := func(string, ...any) {}
	if *verbose {
		logf = log.Printf
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := meshclient.Pipe(ctx, meshclient.Config{
		ControlURL: *control, StateDir: *state, Hostname: *hostname, Target: t, Logf: logf,
	}, os.Stdin, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
