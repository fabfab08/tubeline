# Tubeline

A focused Mac desktop app for YouTube, built with Electron. It shows the real youtube.com and adds a few things around it.

- A toolbar with back, forward, reload and home
- Picture-in-picture
- Watch later and favourites, saved on your Mac
- Profiles, each with its own YouTube cookies and its own saved lists
- Dark and light themes, and keyboard shortcuts for everything

## Profiles

Each profile is a separate browser session, so its account, watch history and settings are kept apart from every other profile. Each profile also has its own watch later and favourites. Click the profile button in the toolbar (or use the Profile menu) to switch, add, rename or delete profiles.

## Signing in to Google

Google blocks sign-in inside apps that embed a web page, so Tubeline's own window stays signed out. When something tries to open Google's sign-in page, Tubeline explains this instead of showing an error.

To use your account, choose **Sign in with Chrome** on a profile (Profiles tab, or Profile > Open This Profile in Chrome to Sign In). That opens the profile's own YouTube window in Google Chrome, where sign-in is allowed. Each profile gets its own Chrome profile, so accounts and histories stay separate. You need Google Chrome installed for this.

## Run it

```bash
npm install
npm start
```

## Build a Mac app

```bash
npm run dist
```

The `.dmg` and `.zip` appear in `dist/` (Apple Silicon). To get downloadable installers for both Apple Silicon and Intel, push a version tag and let GitHub build them:

```bash
git tag v3.0.0
git push origin v3.0.0
```

The workflow in `.github/workflows/release.yml` attaches the `.dmg` files to a GitHub Release. The app is unsigned, so on first launch right-click it and choose Open.

## Shortcuts

| Action | Shortcut |
| --- | --- |
| Search YouTube | Cmd+K |
| Picture in picture | Cmd+Shift+P |
| Favourite / unfavourite video | Cmd+D |
| Watch later / remove | Cmd+Shift+L |
| Show library | Cmd+Shift+B |
| Manage profiles | Cmd+Shift+U |
| Home | Cmd+Shift+H |
| Back / forward | Cmd+[ and Cmd+] |
| Reload | Cmd+R |
| Dark theme on/off | Cmd+Shift+D |
| Zoom in / out / reset | Cmd++ / Cmd+- / Cmd+0 |
| Full screen | Ctrl+Cmd+F, or YouTube's own button or the F key |

On Windows and Linux, use Ctrl instead of Cmd.

## Not included

Ad blocking and video downloading. Both go against YouTube's terms.

## Where your data lives

Settings, the profile list and each profile's saved videos are JSON files in `~/Library/Application Support/Tubeline`. Each profile's YouTube cookies are kept in that same folder.

## Development

`TUBELINE_START_URL=http://127.0.0.1:8099/ npm start` points the app at a stand-in page instead of YouTube, and `TUBELINE_DEBUG=1` prints layout and fullscreen events.
