# Casa TV

An Android TV player and an automatically refreshed, Xtream-compatible live-channel server for Romania and Spain.

## Current status

The server implementation and Android app source are included. The server is **not deployed** and there are no production login details yet. The included automated tests use synthetic playlists; they do not prove the availability of any live channel. A compiled debug APK, when supplied alongside this project, is for installation testing.

## How it works

1. A GitHub Actions job runs hourly, at 17 minutes past the hour. Scheduled jobs can be delayed by GitHub. It commits a small daily channel-count report so the repository records real maintenance activity; GitHub can otherwise disable schedules after 60 days of repository inactivity.
2. The updater reads IPTV-Scraper-Zilla's mixed playlist plus iptv-org's Romania and Spain country lists.
3. It filters by country metadata, channel IDs, and a small set of explicit name mappings. Unknown entries in the mixed playlist are excluded. This selects channels from Romania and Spain; it does not select all Spanish-language channels worldwide.
4. It deduplicates entries with the same identity, preserves stable numeric stream IDs, and keeps alternative URLs. Failed sources retain their last successful snapshot when available.
5. Cloudflare Workers serves an authenticated Xtream-compatible API. The Android app plays the upstream video directly. Compatible external players can use direct URLs or the server's playback redirects.
6. Casa TV refreshes the channel catalogue every 15 minutes while open and when launched. The server's hourly update runs even when the TV is off. Saved channel lists, login details, and stream URLs are encrypted with an Android Keystore key; favourites survive URL changes when the channel identity remains stable.

No video is recorded, stored, transcoded, or relayed. This is a live-TV subset of the Xtream interface, not the original Xtream Codes panel. It supplies no paid-channel entitlement, EPG schedule, catch-up, VOD, or series library. Channel availability, codecs, geographic restrictions, upstream terms, and authorization still apply. Use sources that permit your intended use. The advertised connection count is informational; this version does not enforce concurrent viewing limits.

## Free hosting setup

You need your own GitHub and Cloudflare accounts. Use a public GitHub repository for free standard GitHub Actions runner compute. Never commit login credentials, API tokens, private source URLs, or generated state. Public source files remain public. Cloudflare Workers' free tier has daily request and CPU limits; stay within the free tier and do not enable paid services. There is no guarantee of permanent free quotas or uninterrupted third-party streams.

1. Create a GitHub repository and upload the project files. Leave `.state`, `public/catalog.json`, build caches, `.dev.vars`, and credentials out, as specified by `.gitignore`.
2. In Cloudflare, create an API token using the **Edit Cloudflare Workers** template, scoped to the intended account. Add it as the GitHub Actions secret `CLOUDFLARE_API_TOKEN`. Add the Cloudflare account ID as `CLOUDFLARE_ACCOUNT_ID`.
3. Run **Refresh channels and deploy server** manually under GitHub Actions. Its first deployment creates the `casa-tv` Worker and catalogue. If that Worker name is already in use in your account, change `name` in `wrangler.jsonc` before deploying.
4. In the Worker's settings, add **encrypted secrets** named `XTREAM_USERNAME` and `XTREAM_PASSWORD`. Choose a unique username and a long random password. Never use your Cloudflare or GitHub account password for these. The API remains unavailable until both secrets exist.
5. Use the resulting HTTPS `workers.dev` address as your server URL. In Casa TV, choose **Server login** and enter this address, the username, and the password. Do not include `/player_api.php` in the address.
6. For another Xtream player, choose Xtream login and use the same three values. Select HLS / `m3u8` playback if offered. TS-only players and sources needing special headers may not work. The custom Casa TV app supports the common User-Agent, Referer, and Origin header extensions included by this server.

Cloudflare provider logs and third-party players may expose URLs containing Xtream credentials. Worker observability is disabled in this configuration. Treat the login details as private. This version has one configured viewer account; it is intended for a small personal setup.

## Android box installation

The app supports Android 6.0 (API 23) or later, pending testing on your box. It includes both normal Android and Android TV launcher categories so it can appear on generic Android boxes as well as Android TV launchers.

Transfer the APK to your box using a USB drive or your usual file-transfer app. Open it with the box's file manager and follow Android's installation prompts. Allow installation only for that file manager if Android requests it. No Google Play subscription is needed.

Remote controls: arrows to browse, OK to play, hold OK or Menu to toggle a favourite, Back to return from playback. Search, country filters, refresh, and server login are reachable by remote. Playback tries the next stored alternative when ExoPlayer reports a failure. A source may still buffer or remain unreachable.

## Development

Node.js 22+ is required for the updater and server tests. There are no npm dependencies for those components.

```text
npm test
npm run update
```

For a local API, set `XTREAM_USERNAME` and `XTREAM_PASSWORD` in the environment, then run `npm run dev`. The default binds only to `127.0.0.1:8787`. Set `HOST` explicitly if you need LAN access. Use HTTPS for the hosted server. Cleartext support in the Android app exists for local development and legacy video sources.

Build the Android app using JDK 17+ (JDK 25 is also supported by the selected Gradle version), Android SDK 37, build-tools 36.0.0, and Gradle 9.6.0. Open the project in an Android-capable IDE, or run:

```text
gradlew.bat :app:assembleDebug :app:lintDebug
```

Dependencies: Android Gradle Plugin 9.4.0 and AndroidX Media3 1.11.1. Dependencies are resolved from Google Maven and Maven Central. Use your own release signing key before distributing a production APK. Keep it private and backed up to preserve the ability to ship updates.

## API endpoints

`/player_api.php` uses `username`, `password`, and optional `action` query parameters. Supported actions: `get_live_categories`, `get_live_streams` (optional `category_id`), `get_short_epg`, and `get_simple_data_table`. Empty VOD and series categories are returned for compatibility. `/get.php` exports an authenticated M3U playlist. `/xmltv.php` returns an empty XMLTV file. `/live/USERNAME/PASSWORD/STREAM_ID.m3u8` redirects to the current upstream stream.

The raw catalogue asset is not public; all asset requests pass through the authentication handler. The API does not expose a credential-management panel or a public endpoint for editing sources.

## Sources and documentation

- https://github.com/abusaeeidx/IPTV-Scraper-Zilla
- https://github.com/iptv-org/iptv
- https://developer.android.com/media/media3/exoplayer/hello-world
- https://developers.cloudflare.com/workers/platform/limits/
- https://docs.github.com/en/billing/concepts/product-billing/github-actions

This project contains original integration code. Third-party Android dependencies retain their respective licenses. Upstream playlist entries and media retain their respective rights and restrictions.
