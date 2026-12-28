package meshclient

import (
	"context"
	"io"
	"net/http"
	"testing"
	"time"

	"tailscale.com/tsnet"
)

// A device that starts again (an app back in front after a while away) connects from its saved network map at once
// (the policy's cache-network-maps, deploy/headscale-policy.hujson): no wait for the server's map and a network check
// first, which took about 4 s even on one machine, and over 9 s when the first handshake went to a stale path.
func TestRestartStartsFromSavedMap(t *testing.T) {
	control, cli := headscale(t)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	srv := &tsnet.Server{Dir: t.TempDir(), Hostname: "taskdesk", ControlURL: control, AuthKey: joinKey(t, cli, "taskdesk", "tag:taskdesk"), Logf: func(string, ...any) {}}
	defer srv.Close()
	if _, err := srv.Up(ctx); err != nil {
		t.Fatal(err)
	}
	ln, err := srv.Listen("tcp", ":80")
	must(t, err)
	go http.Serve(ln, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "ok") }))

	firstAnswer := func(n *Node, within time.Duration) time.Duration {
		t0 := time.Now()
		for time.Since(t0) < within {
			req, _ := http.NewRequestWithContext(ctx, "GET", "http://"+n.Addr+"/", nil)
			req.Header.Set(SecretName, n.Secret)
			if res, err := (&http.Client{Timeout: within}).Do(req); err == nil {
				res.Body.Close()
				if res.StatusCode == 200 {
					return time.Since(t0)
				}
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatalf("no answer through the proxy within %v", within)
		return 0
	}

	dir := t.TempDir()
	cfg := Config{ControlURL: control, AuthKey: joinKey(t, cli, "alice@taskdesk.invalid"), StateDir: dir, Hostname: "alice-phone", Target: "taskdesk.mesh.internal:80"}
	n, err := Start(ctx, cfg)
	must(t, err)
	firstAnswer(n, time.Minute)
	n.Close()
	// Away for a while, as the apps are before they start their node again (the iPhone keeps it 20 s): the server no
	// longer trusts the old direct path.
	time.Sleep(10 * time.Second)

	cfg.AuthKey = ""
	t0 := time.Now()
	n, err = Start(ctx, cfg)
	must(t, err)
	defer n.Close()
	up := time.Since(t0)
	answer := firstAnswer(n, 30*time.Second) + up
	t.Logf("restart: running after %v, first answer after %v", up.Round(time.Millisecond), answer.Round(time.Millisecond))
	if up > time.Second {
		t.Fatalf("the node took %v to start again: it did not start from its saved network map", up)
	}
	if answer > 3*time.Second {
		t.Fatalf("the first answer after a restart took %v", answer)
	}
}
