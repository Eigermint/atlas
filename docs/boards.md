# From HTML to a decision

[Atlas](../README.md) runs self-contained HTML in a live, zoomable workspace. Use the Mac app for a shared library, conversations and versions. Open [the standalone example](../examples/live.html) in a browser to explore the canvas offline.

## Home and the library

On first launch, **Open example** loads a notebook, stopwatch and estimate. **Create project** starts an empty canvas. **HTML folder** imports screens and their resources. You can connect an assistant or accept an invitation later.

On return, the dashboard shows the most recent screen and its variant when available, pending decisions, active tasks and recent projects. **Customize** controls which sections appear. Hide preview contents before sharing your screen. Pin frequently used projects from their **•••** menu.

![A returning developer can resume the shared canvas or compare the current variant](images/dashboard.png)

- **Command-K** focuses search. Search for a project, screen, flow, section, control label, recent discussion or assistant task. Try a frame number like `#04`, a control ID like `#submit`, or the beginning of a task ID. Use the arrow keys to select a result and press Enter to open it. Type `/` to see commands for creating, importing, joining and opening settings. A matching frame takes you to its position on the canvas.
- **Projects** and **All artifacts** provide list and grid views. A canvas holds a collection of screens. A standalone artifact opens as an individual HTML document and can also become a screen in a canvas.
- **Inbox** collects requests and unread project activity. **Assistant tasks** shows work in progress and recent results. Open a row to return to the project.
- **Project Trash** supports restore, permanent deletion and emptying the trash. Emptying applies to the whole confirmed selection, even with a search active. Items added or restored after the confirmation opens are spared. Deleting a disk-backed item from the library leaves its original source file on disk.

Use **Settings → Appearance and controls** to choose English, Russian or system language. Pick light, dark or automatic appearance independently. Atlas changes the hub artwork, controls, icon and running Dock icon. Imported designs keep their original styles and content. User labels, comments and typed text stay in their original language.

## Navigate without losing a working prototype

| Action | Result |
|---|---|
| Slide two fingers over the canvas or a preview | Move horizontally, vertically or diagonally at the current scale |
| Pinch or use Control with the wheel | Zoom around the pointer |
| Drag the background | Pan with a mouse |
| Drag a frame by its heading | Move the frame. Use Undo to restore the previous layout |
| Click a frame in the sidebar | Focus it. Use the return arrow near the zoom control to restore the last view |
| Shift-click frames or sidebar entries | Build a selection. Compare two frames or discuss the selection |
| Run a preview | Interact with its HTML. Scroll inside the running frame |
| Expand a frame | Keep the current inputs and timers in the larger player |
| Escape | Return control to the canvas or close the active dialog |
| End or reset a live frame | Discard that session while leaving other frames running |

Use the wheel setting if you prefer a mouse wheel to zoom by default. Reduced motion can follow macOS or be set manually. A new gesture interrupts the current camera transition. At small scales Atlas substitutes thumbnails for full previews. Live sessions keep their own DOM state until ended or reloaded.

Group screens into pages, flows and sections. Each page remembers its view. The player can switch screens across pages and follow links. Back follows the player's navigation history. The canvas retains its own camera.

### Inspect a control

Open **Properties** on a Mac. Pick an element in the preview or choose it in the element tree. Inspect its dimensions, typography, spacing, colors and HTML. Copy the code, discuss the element or ask an assistant to review it. **Copy frame link** includes the selected element when one is active. A teammate needs access to the project to open a shared link.

![Inspecting the Continue button, its frame hierarchy, computed styles and HTML](images/inspect.png)

## Import a project

Add a single HTML file, drop several onto an open canvas, or import a folder as a new project. A first file import on the starter canvas can replace the demonstration frames. Create a separate project to keep both.

By default, the file stem becomes the screen ID. Add `data-proto-goto` to connect screens. Links to unknown IDs appear as warnings. Keyboard users can activate linked controls with Enter or Space.

```html
<button data-proto-goto="review">Review address</button>
```

An ordinary folder import discovers HTML files. Add `screens.json` at its root for stable IDs, ordering, viewport dimensions and shared styles. Paths in the manifest start at the project root. URLs inside HTML and CSS are relative to the file that contains them.

```json
{
  "name": "Checkout",
  "pages": ["Delivery", "Review"],
  "screens": [
    {
      "id": "address",
      "file": "screens/address.html",
      "title": "Shipping address",
      "page": "Delivery",
      "flow": "New order",
      "section": "Customer",
      "width": 390,
      "height": 844
    },
    {
      "id": "review",
      "file": "screens/review.html",
      "title": "Review address",
      "page": "Review",
      "flow": "New order"
    }
  ],
  "css": ["styles/base.css"],
  "kits": {"Compact": "styles/compact.css"},
  "themes": {"Night": "styles/night.css"}
}
```

The style entries are optional. Provide the referenced files or remove those entries. Atlas applies shared styles after the document's own styles. For individual files you can set `artifact-id`, `artifact-flow`, `artifact-section`, `artifact-title` and `artifact-url` metadata. See the [example workspace](../workspace/screens.json).

Include styles, images, fonts and classic scripts in the folder, or embed resources as data URLs. Live screens use isolated frames. Plan for offline content. Remote dependencies, nested frames and server form submission are unsupported. Importing an application that needs its original backend will not reproduce that backend.

## Review and recover

**Create variant** places an independent copy beside its source. Run both or open **Compare variants**. Each pane maintains its own history, inputs and expanded view. A primary variant receives prototype transitions aimed at its source. The original remains selectable.

In a shared project, use the [project decision rules](collaboration.md#choose-a-version-and-hand-it-off) before changing the primary variant or requesting code. In a personal project, use [MCP review comments](local-bridge.md#review-a-specific-canvas) to send a proposal through a trusted local client.

**Remove from canvas** asks for confirmation if the frame is running. Undo immediately or restore it in the removed screens list. The connected folder retains the source file.

A notebook autosaves its text per canvas and screen. Wait for **Saved** before closing a tab. When two windows make overlapping changes, compare the two texts before choosing which one to keep. Arbitrary live HTML may store inputs only in that session.

| What to keep | Use |
|---|---|
| A named checkpoint | Version history. Inspect changes, compare with the current project or restore a separate copy |
| A portable presentation | Download HTML for presentation. Includes the visible screens, needed resources and layout. Inspect the result before sharing |
| An editable project | Export the whole project as `.atlas.json`. Includes project resources, layout, versions, comments and saved notes. Import creates a new copy |
| An active shared workspace | A paired [collaboration project](collaboration.md). Chat, assistant records and device permissions stay in Atlas |

A project export can contain private text and code. Neither export carries live browser execution state or a full backup of a collaboration session. See [backups](macos.md#update-and-rollback) before moving to another Mac.
