# Tubeline

A focused Mac desktop app for YouTube, built with Electron.

- Picture-in-picture for the current video
- Watch later and favourites, saved locally on your computer
- Dark theme by default (toggle in View)
- Keyboard shortcuts for everything
- Stays signed in between launches

## Run it

```bash
npm install
npm start
```

## Build a Mac app

```bash
npm run dist
```

The `.dmg` and `.zip` appear in `dist/` (Apple Silicon).

## Shortcuts

| Action | Shortcut |
| --- | --- |
| Picture in picture | Cmd+Shift+P |
| Favourite / unfavourite video | Cmd+D |
| Watch later / remove | Cmd+Shift+L |
| Show or hide library | Cmd+Shift+B |
| Search YouTube | Cmd+K |
| Back / forward | Cmd+[ and Cmd+] |
| Home | Cmd+Shift+H |
| Reload | Cmd+R |
| Dark theme on/off | Cmd+Shift+D |
| Zoom in / out / reset | Cmd++ / Cmd+- / Cmd+0 |

On Windows and Linux, use Ctrl instead of Cmd.

## Signing in to Google

Use the Sign in button on YouTube or Navigate > Sign in with Google. Your session is kept in the app's own profile, so you only sign in once. Google sometimes refuses sign-in from apps that are not a regular browser; if that happens to you, tell me the exact message and I'll adjust it.

## Where your data lives

Watch later, favourites and window settings are JSON files in the app's user data folder (`~/Library/Application Support/Tubeline` on Mac).

## Not included

Ad blocking. It goes against YouTube's terms, so it was left out on purpose.
