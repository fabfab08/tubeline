# Tubeline

A focused Mac desktop app for YouTube, built with Electron.

- Sign in with your Google account (through your normal browser) to see your subscriptions, liked videos and playlists
- Search YouTube
- Picture-in-picture, which keeps playing while you browse
- Watch later and favourites, saved on your Mac
- Dark and light themes, and keyboard shortcuts for everything

## Why it works this way

Google blocks sign-in inside apps that embed a web page, so Tubeline cannot just show YouTube's own site and let you log in. Instead it uses Google's official YouTube Data API: the sign-in opens in your normal browser, and Tubeline shows your videos in its own layout and plays them with YouTube's embedded player. Tubeline never sees your Google password.

## One-time Google setup (about five minutes, free)

The app walks you through this on first launch. In short:

1. Create a project at console.cloud.google.com and call it Tubeline.
2. Open the YouTube Data API v3 page and press Enable.
3. Open Google Auth Platform and press Get started. Choose External, finish, then under Audience add your own Google email as a test user. Under Data access add the scope `https://www.googleapis.com/auth/youtube.readonly`.
4. Under Clients, create a client of type Desktop app. Copy the Client ID and Client secret.
5. Paste them into Tubeline, then press Sign in with Google. Google may warn that the app is not verified. That is normal for an app you made yourself: press Advanced, then Go to Tubeline.

Your Client ID, secret and sign-in are stored on your Mac only, encrypted with the keychain.

## Things to know

- **Weekly sign-in.** While your Google Cloud app is in Testing mode, Google ends the sign-in after about 7 days. Tubeline shows a Sign in button again and it takes two clicks.
- **Daily limit.** The free YouTube API quota is 10,000 units a day. A search costs 100, so about 100 searches a day. Everything else is cheap.
- **Watch later is local.** YouTube no longer lets apps read your real Watch Later list, so Tubeline keeps its own, along with favourites.
- **No home recommendations.** YouTube does not offer them through the API, so the home page shows new videos from your subscriptions.
- **Ads and Premium.** Videos play in YouTube's embedded player, which shows ads and does not know about a YouTube Premium subscription. Some videos cannot be played outside YouTube. Use the Open on YouTube button for those.
- **No ad blocking.** It goes against YouTube's terms.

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
git tag v2.0.0
git push origin v2.0.0
```

The workflow in `.github/workflows/release.yml` attaches the `.dmg` files to a GitHub Release. The app is unsigned, so on first launch right-click it and choose Open.

## Shortcuts

| Action | Shortcut |
| --- | --- |
| Search YouTube | Cmd+K |
| Picture in picture | Cmd+Shift+P |
| Favourite / unfavourite video | Cmd+D |
| Watch later / remove | Cmd+Shift+L |
| Subscriptions | Cmd+Shift+H |
| Watch later and favourites | Cmd+Shift+B |
| Back | Cmd+[ |
| Dark theme on/off | Cmd+Shift+D |
| Zoom in / out / reset | Cmd++ / Cmd+- / Cmd+0 |

On Windows and Linux, use Ctrl instead of Cmd.

## Where your data lives

Watch later, favourites and settings are JSON files in `~/Library/Application Support/Tubeline`. Your Google details are in `auth.bin` in the same folder, encrypted.

## Development

`TUBELINE_MOCK=1 npm start` runs the app with made-up videos and a pretend signed-in account, so you can work on the interface without Google.
