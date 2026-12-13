package main

import (
	"bufio"
	"encoding/hex"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"
)

// buildHelper builds taskdesk-net as the apps ship it, with the tags of ./build-tags (or with none).
func buildHelper(t *testing.T, withTags bool) string {
	t.Helper()
	bin := filepath.Join(t.TempDir(), "taskdesk-net")
	args := []string{"build", "-o", bin}
	if withTags {
		tags, err := os.ReadFile("build-tags")
		if err != nil {
			t.Fatal(err)
		}
		args = append(args, "-tags", strings.TrimSpace(string(tags)))
	}
	if out, err := exec.Command("go", append(args, ".")...).CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	return bin
}

// The app lets go of the helper by closing its stdin, also while the node still comes up (a join, a server that does
// not answer). A helper that kept connecting held its port and node, and the app that started again took another
// port and started yet again.
func TestEndsWhenStdinClosesWhileConnecting(t *testing.T) {
	dir := t.TempDir()
	bin := buildHelper(t, true)
	// A control server that never answers: the node keeps trying to come up.
	cmd := exec.Command(bin, "--control", "https://127.0.0.1:9", "--state", filepath.Join(dir, "state"), "--target", "taskdesk.mesh.internal:80", "--hostname", "test", "--listen", "127.0.0.1:0")
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	time.Sleep(time.Second)
	select {
	case err := <-done:
		t.Fatalf("ended before stdin closed: %v", err)
	default:
	}
	stdin.Close()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		cmd.Process.Kill()
		t.Fatal("still running 10 s after stdin closed")
	}
}

// A build without ./build-tags would listen on all interfaces again (Windows' firewall asks, #1165): it refuses to run.
func TestRefusesABuildWithoutItsTags(t *testing.T) {
	out, err := exec.Command(buildHelper(t, false), "--control", "https://127.0.0.1:9", "--state", t.TempDir(), "--target", "taskdesk.mesh.internal:80").CombinedOutput()
	if ee, ok := err.(*exec.ExitError); !ok || ee.ExitCode() != 2 || !strings.Contains(string(out), "build-tags") {
		t.Fatalf("got %v, %q; want exit 2 naming build-tags", err, out)
	}
}

// The helper joins a whole network on this machine (internal/desktopcheck: Headscale, a relay, a stand-in server),
// reaches the server through its proxy, and has no socket beyond loopback that others could reach: no TCP listener,
// no unconnected UDP socket. Such a socket is what makes Windows' firewall ask about it, and ask again after every
// update (#1165). Linux only (it reads /proc); needs HEADSCALE_BIN like the end-to-end test.
func TestListensOnLoopbackOnly(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("reads /proc")
	}
	if os.Getenv("HEADSCALE_BIN") == "" {
		t.Skip("HEADSCALE_BIN not set")
	}
	bin := buildHelper(t, true)
	dc := filepath.Join(t.TempDir(), "desktopcheck")
	if out, err := exec.Command("go", "build", "-o", dc, "../../internal/desktopcheck").CombinedOutput(); err != nil {
		t.Fatalf("build desktopcheck: %v\n%s", err, out)
	}
	network := exec.Command(dc, "-codes", "1")
	keepUp, _ := network.StdinPipe()
	codes, _ := network.StdoutPipe()
	var netLog strings.Builder
	network.Stderr = &netLog
	if err := network.Start(); err != nil {
		t.Fatal(err)
	}
	// Ends when its stdin closes (and stops its Headscale with it).
	t.Cleanup(func() {
		keepUp.Close()
		network.Wait()
		if t.Failed() {
			t.Logf("network:\n%s", netLog.String())
		}
	})
	line, err := bufio.NewReader(codes).ReadString('\n')
	if err != nil {
		t.Fatalf("no invite link: %v", err)
	}
	u, err := url.Parse(strings.TrimSpace(line))
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()

	helper := exec.Command(bin, "--control", q.Get("control"), "--state", t.TempDir(), "--target", q.Get("target"), "--hostname", "alice-pc", "--authkey-stdin")
	in, _ := helper.StdinPipe()
	outp, _ := helper.StdoutPipe()
	if err := helper.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { in.Close(); helper.Process.Kill(); helper.Wait() })
	io.WriteString(in, q.Get("key")+"\n") // stdin stays open: closing it ends the helper
	first, err := bufio.NewReader(outp).ReadString('\n')
	if err != nil {
		t.Fatalf("the helper did not come up: %v", err)
	}
	var up struct{ Listen, Secret string }
	if err := json.Unmarshal([]byte(first), &up); err != nil {
		t.Fatalf("%q: %v", first, err)
	}

	var body string
	for i := 0; i < 30 && !strings.Contains(body, "alice@taskdesk.invalid"); i++ {
		req, _ := http.NewRequest("GET", "http://"+up.Listen+"/", nil)
		req.Header.Set("X-Taskdesk-Net", up.Secret)
		if res, err := http.DefaultClient.Do(req); err == nil {
			b, _ := io.ReadAll(res.Body)
			res.Body.Close()
			body = string(b)
		}
		if !strings.Contains(body, "alice@taskdesk.invalid") {
			time.Sleep(2 * time.Second)
		}
	}
	if !strings.Contains(body, "alice@taskdesk.invalid") {
		t.Fatalf("the server was not reached through the relay: %q", body)
	}
	time.Sleep(2 * time.Second) // what the node opens after its first netmap (the peer API) is up by now
	if open := openOutside(t, helper.Process.Pid); len(open) > 0 {
		t.Fatalf("the helper listens beyond loopback: %v", open)
	}
}

// openOutside lists the process's TCP listeners and unconnected UDP sockets whose address is not loopback.
func openOutside(t *testing.T, pid int) []string {
	t.Helper()
	fds, err := os.ReadDir(filepath.Join("/proc", strconv.Itoa(pid), "fd"))
	if err != nil {
		t.Fatal(err)
	}
	mine := map[string]bool{}
	for _, fd := range fds {
		if l, err := os.Readlink(filepath.Join("/proc", strconv.Itoa(pid), "fd", fd.Name())); err == nil && strings.HasPrefix(l, "socket:[") {
			mine[strings.TrimSuffix(strings.TrimPrefix(l, "socket:["), "]")] = true
		}
	}
	var out []string
	for _, proto := range []string{"tcp", "tcp6", "udp", "udp6"} {
		b, err := os.ReadFile(filepath.Join("/proc", strconv.Itoa(pid), "net", proto))
		if err != nil {
			continue
		}
		for _, row := range strings.Split(string(b), "\n")[1:] {
			f := strings.Fields(row)
			if len(f) < 10 || !mine[f[9]] {
				continue
			}
			local, remote := procAddr(f[1]), procAddr(f[2])
			open := f[3] == "0A" // TCP_LISTEN
			if strings.HasPrefix(proto, "udp") {
				open = remote == nil || remote.IsUnspecified()
			}
			if open && (local == nil || !local.IsLoopback()) {
				out = append(out, proto+" "+f[1])
			}
		}
	}
	return out
}

// procAddr reads the address part of /proc/net/{tcp,udp}[6]'s "HEX:PORT": 32-bit words in host (little-endian) order.
func procAddr(s string) net.IP {
	h, _, _ := strings.Cut(s, ":")
	b, err := hex.DecodeString(h)
	if err != nil || (len(b) != 4 && len(b) != 16) {
		return nil
	}
	for i := 0; i < len(b); i += 4 {
		b[i], b[i+1], b[i+2], b[i+3] = b[i+3], b[i+2], b[i+1], b[i]
	}
	return net.IP(b)
}
