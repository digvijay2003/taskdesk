package meshclient

// reachControl's answers for each way the control cannot be reached (reach.go), without a mesh.

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestReachControlSaysWhichStepFailed(t *testing.T) {
	ok := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/key" {
			http.NotFound(w, r)
			return
		}
		fmt.Fprint(w, `{"publicKey":"mkey:x"}`)
	}))
	defer ok.Close()
	wrong := httptest.NewServer(http.NotFoundHandler())
	defer wrong.Close()
	// A certificate this computer does not trust (httptest's own).
	untrusted := httptest.NewTLSServer(http.NotFoundHandler())
	defer untrusted.Close()
	// A port nothing listens on.
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	closed := "http://" + l.Addr().String()
	l.Close()

	for _, c := range []struct {
		name, control, want string
	}{
		{"answers", ok.URL, ""},
		{"wrong server", wrong.URL, "answered HTTP 404"},
		{"untrusted certificate", untrusted.URL, "does not trust the certificate"},
		{"refused", closed, "refuses connections"},
		{"no such name", "https://taskdesk-control.invalid", "does not resolve"},
	} {
		got := reachControl(context.Background(), c.control)
		if c.want == "" && got != "" || c.want != "" && !strings.Contains(got, c.want) {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}

func TestUpErrorOnlyExplainsTimeouts(t *testing.T) {
	closed := "https://taskdesk-control.invalid"
	if e := upError(context.Background(), closed, errors.New("backend: authkey expired")).Error(); e != "meshclient: joining the mesh: backend: authkey expired" {
		t.Errorf("key error changed: %q", e)
	}
	e := upError(context.Background(), closed, fmt.Errorf("tsnet.Up: %w", context.DeadlineExceeded))
	if !errors.Is(e, context.DeadlineExceeded) || !strings.Contains(e.Error(), "timed out: the name taskdesk-control.invalid does not resolve") {
		t.Errorf("timeout: %q", e)
	}
	// The person stopped it: no check, nothing to explain.
	stopped, cancel := context.WithCancel(context.Background())
	cancel()
	if e := upError(stopped, closed, context.DeadlineExceeded).Error(); strings.Contains(e, "resolve") {
		t.Errorf("stopped: %q", e)
	}
}
