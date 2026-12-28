// desktopcheck: a whole Dreamshift network on one machine for the desktop app's check (scripts/mesh-desktop-check.sh):
// a DERP relay, the pinned Headscale (HEADSCALE_BIN), and a stand-in Dreamshift server on the network ("taskdesk", tagged
// like the real one) whose page names the login that reached it. It prints one invite link per line for the person
// alice@taskdesk.invalid (as server/mesh.ts makes them), one per -codes, then -bob codes for a second person,
// bob@taskdesk.invalid (the same computer joins again as another person, #1112), and runs until stdin closes.
//
// Not shipped: only CI and a developer run it (go run ./internal/desktopcheck).
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"tailscale.com/derp/derpserver"
	"tailscale.com/tsnet"
	"tailscale.com/types/key"
)

func freePort() int {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

func must(err error) {
	if err != nil {
		log.Fatal(err)
	}
}

func main() {
	codes := flag.Int("codes", 2, "how many invite links to print")
	bobCodes := flag.Int("bob", 0, "how many invite links for a second person to print after alice's")
	policyFile := flag.String("policy", "", "Headscale's access rule (deploy/headscale-policy.hujson); empty: the rule without its node attributes")
	flag.Parse()
	bin := os.Getenv("HEADSCALE_BIN")
	if bin == "" {
		bin = "headscale"
	}
	dir, err := os.MkdirTemp("", "desktopcheck-")
	must(err)
	defer os.RemoveAll(dir)

	// The relay: the nodes on this machine meet through it.
	d := derpserver.New(key.NewNode(), func(string, ...any) {})
	relay := httptest.NewUnstartedServer(derpserver.Handler(d))
	relay.Config.ErrorLog = log.New(io.Discard, "", 0)
	relay.StartTLS()
	defer relay.Close()
	ru, _ := url.Parse(relay.URL)
	_, relayPort, _ := net.SplitHostPort(ru.Host)

	port := freePort()
	control := fmt.Sprintf("http://127.0.0.1:%d", port)
	cfg := fmt.Sprintf(`server_url: %[1]s
listen_addr: 127.0.0.1:%[2]d
metrics_listen_addr: 127.0.0.1:%[3]d
grpc_listen_addr: 127.0.0.1:%[4]d
noise:
  private_key_path: %[5]s/noise.key
prefixes:
  v4: 100.88.0.0/16  # private-scan: allow the network's own address range, not a host
  v6: fd7a:115c:a1e0:7a5d::/64
derp:
  server:
    enabled: false
  urls: []
  paths: [%[5]s/derp.yaml]
  auto_update_enabled: false
disable_check_updates: true
database:
  type: sqlite
  sqlite:
    path: %[5]s/db.sqlite
policy:
  mode: file
  path: %[5]s/policy.hujson
dns:
  magic_dns: true
  base_domain: mesh.internal
  override_local_dns: false
  nameservers:
    global: []
unix_socket: %[5]s/hs.sock
unix_socket_permission: "0770"
`, control, port, freePort(), freePort(), dir)
	must(os.WriteFile(filepath.Join(dir, "config.yaml"), []byte(cfg), 0o600))
	must(os.WriteFile(filepath.Join(dir, "derp.yaml"), []byte(fmt.Sprintf("regions:\n  900:\n    regionid: 900\n    regioncode: t\n    regionname: T\n    nodes:\n      - name: 900a\n        regionid: 900\n        hostname: 127.0.0.1\n        ipv4: 127.0.0.1\n        stunport: -1\n        derpport: %s\n        insecurefortests: true\n", relayPort)), 0o600))
	// The real rule (deploy/headscale-policy.hujson, which scripts/server/mesh.sh writes): people's devices reach
	// only the server.
	policy := []byte(`{"tagOwners":{"tag:taskdesk":[]},"acls":[{"action":"accept","src":["autogroup:member"],"dst":["tag:taskdesk:*"]}]}`)
	if *policyFile != "" {
		b, err := os.ReadFile(*policyFile)
		must(err)
		policy = b
	}
	must(os.WriteFile(filepath.Join(dir, "policy.hujson"), policy, 0o600))
	hs := exec.Command(bin, "-c", filepath.Join(dir, "config.yaml"), "serve")
	hs.Stdout, hs.Stderr = io.Discard, os.Stderr
	must(hs.Start())
	defer func() { hs.Process.Kill(); hs.Wait() }()
	cli := func(args ...string) []byte {
		out, err := exec.Command(bin, append([]string{"-c", filepath.Join(dir, "config.yaml"), "-o", "json", "--force"}, args...)...).Output()
		if err != nil {
			log.Fatalf("headscale %v: %v", args, err)
		}
		return out
	}
	for i := 0; ; i++ {
		if exec.Command(bin, "-c", filepath.Join(dir, "config.yaml"), "users", "list").Run() == nil {
			break
		}
		if i > 120 {
			log.Fatal("headscale did not start")
		}
		time.Sleep(250 * time.Millisecond)
	}
	user := func(name string) string {
		var u struct {
			ID json.Number `json:"id"`
		}
		must(json.Unmarshal(cli("users", "create", name), &u))
		return u.ID.String()
	}
	keyFor := func(id string, tags ...string) string {
		args := []string{"preauthkeys", "create", "--user", id, "--expiration", "30m"}
		if len(tags) > 0 {
			args = append(args, "--tags", strings.Join(tags, ","))
		}
		var k struct{ Key string }
		must(json.Unmarshal(cli(args...), &k))
		return k.Key
	}

	// The stand-in server: its page says who reached it, as the real one knows the person from the node.
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	srv := &tsnet.Server{Dir: filepath.Join(dir, "server"), Hostname: "taskdesk", ControlURL: control, AuthKey: keyFor(user("taskdesk"), "tag:taskdesk"), Logf: func(string, ...any) {}}
	defer srv.Close()
	_, err = srv.Up(ctx)
	must(err)
	ln, err := srv.Listen("tcp", ":80")
	must(err)
	lc, err := srv.LocalClient()
	must(err)
	go http.Serve(ln, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		who, err := lc.WhoIs(r.Context(), r.RemoteAddr)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		login := who.UserProfile.LoginName
		log.Printf("request %s %s from %s (host %s)", r.Method, r.URL.Path, login, r.Host)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprintf(w, "<!doctype html><title>Dreamshift %s</title><body>Dreamshift for %s, host %s</body>", login, login, r.Host)
	}))

	alice := user("alice@taskdesk.invalid")
	for i := 0; i < *codes; i++ {
		q := url.Values{"control": {control}, "target": {"taskdesk.mesh.internal:80"}, "key": {keyFor(alice)}}
		fmt.Println("taskdesk://join?" + q.Encode())
	}
	if *bobCodes > 0 {
		bob := user("bob@taskdesk.invalid")
		for i := 0; i < *bobCodes; i++ {
			q := url.Values{"control": {control}, "target": {"taskdesk.mesh.internal:80"}, "key": {keyFor(bob)}}
			fmt.Println("taskdesk://join?" + q.Encode())
		}
	}
	// Until the script is done.
	io.Copy(io.Discard, bufio.NewReader(os.Stdin))
}
