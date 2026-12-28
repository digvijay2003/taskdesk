# Privacy practices tab (Chrome Web Store dashboard)

## Single purpose

Connect this Chrome to the person's own Dreamshift server, so that the person's Dreamshift agents can open, read and operate browser tabs in the background on the person's behalf.

## Permission justifications

**debugger**: The extension's single purpose is to let the person's agents operate tabs. It attaches Chrome's debugger (the Chrome DevTools Protocol) to a tab only when an agent on the person's connected Dreamshift server asks to use that tab, and passes the agent's commands (navigate, read the page, click, type, screenshot) to it. Chrome shows its debugging bar on every such tab. The extension detaches when the agent is done or the connection ends.

**tabs**: Needed to list the open tabs (address and title) for the connected Dreamshift, so an agent can pick a tab or open a new background tab, and to notice when a tab closes so its agent claim ends.

**alarms**: Keeps the connection to the person's Dreamshift alive: a 30-second alarm reconnects the WebSocket after the service worker was stopped or the network changed.

**storage**: Stores the address of the person's Dreamshift server and its access token in chrome.storage.local after the person allows the connection. Disconnect removes both.

**Host permissions**: none. The extension requests no host permissions and injects no content scripts.

**web_accessible_resources (connect.html)**: Dreamshift's own web page opens the extension's confirm page (`chrome-extension://<id>/connect.html#...`) when the person clicks Connect. The page only reads its own address fragment and shows the confirm question; it reads nothing from the page that opened it. It refuses to work inside a frame (`frame-ancestors 'none'` in the extension's CSP, plus a check in the page) or outside a tab of its own, shows the server's host and port, keeps its Connect button off for a second after it becomes visible, and asks a second time before it replaces an existing connection.

**Remote code**: No. All code is in the package. The extension does not use eval, `new Function` or remote scripts. It exchanges only data (DevTools Protocol messages as JSON) with the person's own server.

## Data usage (form answers)

What the extension handles, only between the person's Chrome and the person's own Dreamshift server:

- **Website content**: yes. Page content and screenshots of tabs an agent uses go to the person's own Dreamshift server.
- **Web history**: yes. Addresses and titles of open tabs go to the person's own Dreamshift server.
- **User activity**: yes. Clicks and keystrokes the agent sends to a tab.
- **Authentication information**: the access token for the person's own Dreamshift server, stored locally.
- Personally identifiable, health, financial, personal communications, location: not collected by the extension. (A page an agent opens can show such data; it goes only to the person's own server, like the rest of the page content.)

Certifications (all true):

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

Privacy policy URL: https://dreamshift.dev/privacy.html#chrome-extension
