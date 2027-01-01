package meshclient

// End to end on one machine: a real Headscale (HEADSCALE_BIN, e.g. from scripts/install-headscale.sh or the CI job),
// a server node (tsnet) whose handler names the caller with WhoIs, as `tailscale serve` does, and a client node with
// the local proxy. Skipped without HEADSCALE_BIN.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"tailscale.com/derp/derpserver"
	"tailscale.com/tsnet"
	"tailscale.com/types/key"
)

// derpRelay is a relay (DERP) for the test on this machine, like the one Headscale runs on a real server.
func derpRelay(t *testing.T) int {
	d := derpserver.New(key.NewNode(), func(string, ...any) {})
	ts := httptest.NewUnstartedServer(derpserver.Handler(d))
	ts.Config.ErrorLog = nil
	ts.StartTLS()
	t.Cleanup(func() { ts.Close(); d.Close() })
	u, _ := url.Parse(ts.URL)
	_, p, _ := net.SplitHostPort(u.Host)
	var port int
	fmt.Sscan(p, &port)
	return port
}

func freePort(t *testing.T) int {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

func headscale(t *testing.T) (control string, cli func(args ...string) []byte) {
	bin := os.Getenv("HEADSCALE_BIN")
	if bin == "" {
		t.Skip("HEADSCALE_BIN not set")
	}
	dir := t.TempDir()
	port := freePort(t)
	control = fmt.Sprintf("http://127.0.0.1:%d", port)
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
`, control, port, freePort(t), freePort(t), dir)
	must(t, os.WriteFile(filepath.Join(dir, "config.yaml"), []byte(cfg), 0o600))
	relay := derpRelay(t)
	must(t, os.WriteFile(filepath.Join(dir, "derp.yaml"), []byte(fmt.Sprintf("regions:\n  900:\n    regionid: 900\n    regioncode: t\n    regionname: T\n    nodes:\n      - name: 900a\n        regionid: 900\n        hostname: 127.0.0.1\n        ipv4: 127.0.0.1\n        stunport: -1\n        derpport: %d\n        insecurefortests: true\n", relay)), 0o600))
	// The rule every server has (scripts/server/mesh.sh writes it, mesh-auto.sh keeps it current).
	policy, err := os.ReadFile(filepath.Join("..", "..", "deploy", "headscale-policy.hujson"))
	must(t, err)
	must(t, os.WriteFile(filepath.Join(dir, "policy.hujson"), policy, 0o600))
	cmd := exec.Command(bin, "-c", filepath.Join(dir, "config.yaml"), "serve")
	cmd.Stdout, cmd.Stderr = io.Discard, io.Discard
	must(t, cmd.Start())
	t.Cleanup(func() { cmd.Process.Kill(); cmd.Wait() })
	cli = func(args ...string) []byte {
		out, err := exec.Command(bin, append([]string{"-c", filepath.Join(dir, "config.yaml"), "-o", "json", "--force"}, args...)...).Output()
		if err != nil {
			t.Fatalf("headscale %v: %v", args, err)
		}
		return out
	}
	for i := 0; i < 60; i++ {
		if err := exec.Command(bin, "-c", filepath.Join(dir, "config.yaml"), "users", "list").Run(); err == nil {
			return
		}
		time.Sleep(250 * time.Millisecond)
	}
	t.Fatal("headscale did not start")
	return
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func joinKey(t *testing.T, cli func(...string) []byte, user string, tags ...string) string {
	var u struct {
		ID json.Number `json:"id"`
	}
	must(t, json.Unmarshal(cli("users", "create", user), &u))
	args := []string{"preauthkeys", "create", "--user", u.ID.String(), "--expiration", "10m"}
	if len(tags) > 0 {
		args = append(args, "--tags", strings.Join(tags, ","))
	}
	var k struct{ Key string }
	must(t, json.Unmarshal(cli(args...), &k))
	return k.Key
}

func TestEndToEnd(t *testing.T) {
	control, cli := headscale(t)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	// The Dreamshift server's node: answers with the caller's login, like `tailscale serve`'s Tailscale-User-Login.
	srv := &tsnet.Server{Dir: t.TempDir(), Hostname: "taskdesk", ControlURL: control, AuthKey: joinKey(t, cli, "taskdesk", "tag:taskdesk"), Logf: func(string, ...any) {}}
	defer srv.Close()
	if _, err := srv.Up(ctx); err != nil {
		t.Fatal(err)
	}
	ln, err := srv.Listen("tcp", ":80")
	must(t, err)
	lc, err := srv.LocalClient()
	must(t, err)
	go http.Serve(ln, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		who, err := lc.WhoIs(r.Context(), r.RemoteAddr)
		if err != nil {
			http.Error(w, err.Error(), 500)
			return
		}
		fmt.Fprintf(w, "login=%s host=%s origin=%s forged=%s cookie=%s", who.UserProfile.LoginName, r.Host, r.Header.Get("Origin"), r.Header.Get("Tailscale-User-Login"), r.Header.Get("Cookie"))
	}))

	n, err := Start(ctx, Config{ControlURL: control, AuthKey: joinKey(t, cli, "alice@taskdesk.invalid"), StateDir: t.TempDir(), Hostname: "alice-mac", Target: "taskdesk.mesh.internal:80"})
	must(t, err)
	defer n.Close()

	do := func(path string, h map[string]string) (int, string) {
		req, _ := http.NewRequestWithContext(ctx, "GET", "http://"+n.Addr+path, nil)
		for k, v := range h {
			if k == "Host" {
				req.Host = v
			} else {
				req.Header.Set(k, v)
			}
		}
		c := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		res, err := c.Do(req)
		if err != nil {
			return 0, err.Error()
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b)
	}

	if code, _ := do("/", nil); code != http.StatusForbidden {
		t.Fatalf("without the secret: %d, want 403", code)
	}
	if code, _ := do("/", map[string]string{SecretName: n.Secret, "Host": "evil.example"}); code != http.StatusMisdirectedRequest {
		t.Fatalf("foreign Host: %d, want 421", code)
	}
	if code, _ := do("/", map[string]string{SecretName: strings.Repeat("0", len(n.Secret))}); code != http.StatusForbidden {
		t.Fatalf("wrong secret: %d, want 403", code)
	}
	// The first path to the server may take a moment: try for up to a minute.
	var body string
	for i := 0; i < 30; i++ {
		var code int
		code, body = do("/x", map[string]string{SecretName: n.Secret, "Origin": "http://" + n.Addr, "Tailscale-User-Login": "admin@taskdesk.invalid", "Cookie": "a=1; X-Taskdesk-Net=" + n.Secret})
		if code == 200 {
			break
		}
		time.Sleep(2 * time.Second)
	}
	for _, want := range []string{"login=alice@taskdesk.invalid", "host=taskdesk.mesh.internal", "origin=http://taskdesk.mesh.internal", "forged= ", "cookie=a=1"} {
		if !strings.Contains(body+" ", want) {
			t.Fatalf("got %q, want it to contain %q", body, want)
		}
	}
	if strings.Contains(body, n.Secret) {
		t.Fatalf("the secret reached the server: %q", body)
	}

	// The desktop app's first load: ?taskdesk-net=<secret> becomes a cookie and a clean address.
	req, _ := http.NewRequest("GET", "http://"+n.Addr+"/?a=1&taskdesk-net="+n.Secret, nil)
	res, err := (&http.Transport{}).RoundTrip(req)
	must(t, err)
	if res.StatusCode != http.StatusFound || res.Header.Get("Location") != "/?a=1" || !strings.Contains(res.Header.Get("Set-Cookie"), SecretName+"="+n.Secret) {
		t.Fatalf("query secret: %d %q %q", res.StatusCode, res.Header.Get("Location"), res.Header.Get("Set-Cookie"))
	}

	// Another person's device cannot reach alice's (the rule allows only tag:taskdesk as a destination).
	bob, err := Start(ctx, Config{ControlURL: control, AuthKey: joinKey(t, cli, "bob@taskdesk.invalid"), StateDir: t.TempDir(), Hostname: "bob-mac", Target: "alice-mac:80"})
	must(t, err)
	defer bob.Close()
	dctx, dcancel := context.WithTimeout(ctx, 10*time.Second)
	defer dcancel()
	if c, err := bob.dial(dctx, "tcp", n.IP()+":22"); err == nil {
		c.Close()
		t.Fatal("bob reached alice's device")
	}
}

// A computer that joined as one person and then gets another person's invite link (File › Change Server…, #1112): the
// old node leaves the network (Logout) and the new join starts in a fresh state folder, so the server gets a second,
// separate node that comes up as the new person, never two nodes with the same machine key.
func TestRejoinAsAnotherPerson(t *testing.T) {
	control, cli := headscale(t)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	oldDir := t.TempDir()
	alice, err := Start(ctx, Config{ControlURL: control, AuthKey: joinKey(t, cli, "alice@taskdesk.invalid"), StateDir: oldDir, Hostname: "mac", Target: "taskdesk.mesh.internal:80"})
	must(t, err)
	alice.Close()

	must(t, Logout(ctx, Config{ControlURL: control, StateDir: oldDir, Hostname: "mac"}))
	// Nothing left to log out: no error.
	must(t, Logout(ctx, Config{ControlURL: control, StateDir: oldDir, Hostname: "mac"}))
	must(t, Logout(ctx, Config{ControlURL: control, StateDir: t.TempDir(), Hostname: "mac"}))

	bob, err := Start(ctx, Config{ControlURL: control, AuthKey: joinKey(t, cli, "bob@taskdesk.invalid"), StateDir: t.TempDir(), Hostname: "mac", Target: "taskdesk.mesh.internal:80"})
	must(t, err)
	defer bob.Close()

	type node struct {
		MachineKey string `json:"machine_key"`
		NodeKey    string `json:"node_key"`
		User       struct {
			Name string `json:"name"`
		} `json:"user"`
		Expiry *struct {
			Seconds int64 `json:"seconds"`
		} `json:"expiry"`
	}
	var nodes []node
	must(t, json.Unmarshal(cli("nodes", "list"), &nodes))
	byUser := map[string]node{}
	for _, n := range nodes {
		byUser[n.User.Name] = n
	}
	a, okA := byUser["alice@taskdesk.invalid"]
	b, okB := byUser["bob@taskdesk.invalid"]
	if !okA || !okB {
		t.Fatalf("nodes: %+v", nodes)
	}
	if a.MachineKey == b.MachineKey || a.NodeKey == b.NodeKey {
		t.Fatalf("bob's node re-used alice's keys: %+v", nodes)
	}
	if a.Expiry == nil || a.Expiry.Seconds <= 0 || time.Unix(a.Expiry.Seconds, 0).After(time.Now()) {
		t.Fatalf("alice's old node is not logged out (expiry %+v)", a.Expiry)
	}
	if bob.IP() == "" {
		t.Fatal("bob's node has no address")
	}
}

// A device removed on the server (`headscale nodes delete`): while running, the proxy starts answering 502 with
// X-Taskdesk-Net-Error: removed; on a fresh start without an AuthKey, Start fails fast with ErrRemoved instead of
// waiting out tsnet.Up's 60 s timeout. A device still on the network still reconnects cleanly.
func TestRemovedNode(t *testing.T) {
	control, cli := headscale(t)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	dir := t.TempDir()
	n, err := Start(ctx, Config{ControlURL: control, AuthKey: joinKey(t, cli, "alice@taskdesk.invalid"), StateDir: dir, Hostname: "alice-phone", Target: "taskdesk.mesh.internal:80"})
	must(t, err)

	// Reconnecting while still registered works cleanly without an AuthKey.
	n.Close()
	n, err = Start(ctx, Config{ControlURL: control, StateDir: dir, Hostname: "alice-phone", Target: "taskdesk.mesh.internal:80"})
	must(t, err)

	var nodes []struct {
		ID json.Number `json:"id"`
	}
	must(t, json.Unmarshal(cli("nodes", "list"), &nodes))
	if len(nodes) == 0 {
		t.Fatal("no registered node found")
	}
	cli("nodes", "delete", "--identifier", nodes[0].ID.String())

	// While running: the proxy must notice NeedsLogin and answer 502 with ErrorHeader "removed".
	deadline := time.Now().Add(15 * time.Second)
	gotRemoved := false
	for time.Now().Before(deadline) {
		req, _ := http.NewRequestWithContext(ctx, "GET", "http://"+n.Addr+"/api/tasks", nil)
		req.Header.Set(SecretName, n.Secret)
		res, err := (&http.Client{Timeout: 3 * time.Second}).Do(req)
		if err == nil {
			res.Body.Close()
			if res.StatusCode == http.StatusBadGateway && res.Header.Get(ErrorHeader) == "removed" {
				gotRemoved = true
				break
			}
		}
		time.Sleep(250 * time.Millisecond)
	}
	n.Close()
	if !gotRemoved {
		t.Fatal("running proxy did not report removed after headscale deleted the node")
	}

	// Starting again without an AuthKey fails fast with ErrRemoved (well under ts.Up's 60 s timeout).
	started := time.Now()
	_, err = Start(ctx, Config{ControlURL: control, StateDir: dir, Hostname: "alice-phone", Target: "taskdesk.mesh.internal:80"})
	if !errors.Is(err, ErrRemoved) {
		t.Fatalf("Start after removal: got %v, want ErrRemoved", err)
	}
	if time.Since(started) > 20*time.Second {
		t.Fatalf("Start after removal took %v, expected fast failure", time.Since(started))
	}
}
