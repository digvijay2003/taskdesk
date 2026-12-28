// Package mobile is the Dreamshift network for the phone apps, built with gomobile (an .xcframework for iOS, an .aar for
// Android). Only simple types cross the boundary. The app keeps the returned secret in memory and sends it as the
// X-Taskdesk-Net header on every request to the returned local address. No VPN profile or entitlement: the node is
// userspace and carries only the app's own traffic.
package mobile

import (
	"context"
	"encoding/json"
	"sync"

	"github.com/dreamshiftdev/dreamshift/mesh/meshclient"
)

var (
	mu   sync.Mutex
	node *meshclient.Node
)

// Start joins the mesh (authKey only the first time; stateDir keeps the node's keys) and returns
// {"listen":"127.0.0.1:<port>","secret":"…","ip":"…"} as JSON. A second Start returns the running node.
func Start(controlURL, authKey, stateDir, hostname, target string) (string, error) {
	mu.Lock()
	defer mu.Unlock()
	if node == nil {
		n, err := meshclient.Start(context.Background(), meshclient.Config{
			ControlURL: controlURL, AuthKey: authKey, StateDir: stateDir, Hostname: hostname, Target: target,
		})
		if err != nil {
			return "", err
		}
		node = n
	}
	out, _ := json.Marshal(map[string]string{"listen": node.Addr, "secret": node.Secret, "ip": node.IP()})
	return string(out), nil
}

// preview owns the loopback listeners of the phone's local browser (meshclient/preview.go). They belong to the
// process, not to the node: a node that stops and starts again keeps their ports.
var preview = meshclient.NewPreview(func() *meshclient.Node {
	mu.Lock()
	defer mu.Unlock()
	return node
})

// PreviewFiles returns the port of the loopback listener for a task's files (`/local-browser/<token>/…`): the web view
// loads `http://127.0.0.1:<port>/local-browser/…` itself. bearer is the person's token for the server.
func PreviewFiles(bearer string) (int, error) {
	p, err := preview.Files(bearer)
	return p, err
}

// PreviewShare returns {"port":…,"token":…} for a share's own loopback listener. The web view first opens
// `http://127.0.0.1:<port>/__td/open/<token>?to=<path>` once, which sets the cookie the listener asks for.
func PreviewShare(shareID, bearer string) (string, error) {
	port, token, err := preview.Share(shareID, bearer)
	if err != nil {
		return "", err
	}
	out, _ := json.Marshal(map[string]any{"port": port, "token": token})
	return string(out), nil
}

// PreviewCloseShare ends a share's listener.
func PreviewCloseShare(shareID string) { preview.CloseShare(shareID) }

// PreviewClose ends every preview listener (the person leaves the server).
func PreviewClose() { preview.Close() }

// Stop ends the node (the app goes to the background for long, or the person leaves the server).
func Stop() {
	mu.Lock()
	defer mu.Unlock()
	if node != nil {
		node.Close()
		node = nil
	}
}

// NetworkChanged tells the running node that the phone's network changed (the app's network callback: Wi-Fi to
// mobile data, another Wi-Fi, lost or back). The node keeps running with the same address and secret, binds its
// sockets anew and finds its paths again; requests go on within about the time the network itself was away.
// ifName is the interface that now carries the traffic ("en0", "pdp_ip0", "wlan0", "rmnet_data0"; "" when there is
// none), gateway its gateway (Android; "" when not known). Without a running node it only records the interface,
// so the next Start binds to the phone's current network and not to one it left while the app was in the background.
func NetworkChanged(ifName, gateway string) {
	mu.Lock()
	n := node
	mu.Unlock()
	if n != nil {
		n.NetworkChanged(ifName, gateway)
	} else {
		meshclient.SetDefaultRoute(ifName, gateway)
	}
}
