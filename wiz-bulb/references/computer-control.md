# Practice and computer control

## Connect a bulb that already works in WiZ

Confirm the computer is on the same main home network as the bulb. Wired connections and Wi-Fi can share a home network. A guest network may keep devices apart.

Guide the user to **Settings → Lights** in the WiZ app and have them tap the bulb’s name. Tap the small **V-shaped arrow (⌄)** next to its name, then **Device info**. Look for **IP address**, a set of four numbers separated by dots. If controls differ, ask what is on screen. If the address is missing in WiZ, guide the user to the router’s connected-device list using the manufacturer’s instructions. The router may show a name starting with “wiz_” in place of the name in WiZ. Check the bulb’s network address or hardware address before choosing a device. [WiZ guide to finding Device info](https://faq.wizconnected.com/hc/en/7-wiz-v2/faq/783-what-is-my-home-id-and-where-can-i-find-it/)

Use the current private IPv4 address for the first test. Ask the learner to tell you the number they see, then set WIZ_HOST for the process yourself. Keep the address out of code, saved examples, and skill files. Use only that bulb’s address. Avoid network discovery scans.

Run the simulated checks before contacting the bulb. In real mode, start by reading the state with writes disabled. Get the user's approval before the first power change unless they requested the specific action. For a round-trip test, agree on the two changes and confirm each one by reading the state from the bulb. Restore its starting state. Report a timeout or unexpected read as an unverified result.

If local status fails, recheck the bulb in the app, the computer’s network, and the bulb’s current address. If those check out, the home owner can review **Allow local communication** in WiZ’s home security settings. Let the owner decide whether to enable it. App control remains available if local control is unavailable. [WiZ documentation for local access](https://www.wizconnected.com/en-us/support/data-notice)

## Keep the same address for repeat use

An address reservation is optional. If the user wants reliable repeat access, explain that their router can give the bulb the same address each time. Ask for the router app or model only when helping with this. Find the bulb in the router’s connected-device list first. It may have a different name. Match it to the bulb’s address or hardware address, then guide the user to the reservation setting. Have the user save the bulb’s existing address themselves. If they cannot administer the router, continue with the current address and help them find it again if it changes.

For TP-Link Deco, find and verify the bulb in **Network → Online Clients**. In a later step, use **More → Advanced → Address Reservation**, tap **+**, choose **Select from Client**, select the verified bulb, and tap **Done**. Check the resulting reservation shows the expected address. Other routers use different labels. [TP-Link connected-device guide](https://www.tp-link.com/us/support/faq/3036/) · [TP-Link address reservation guide](https://www.tp-link.com/us/support/faq/1795/)

## Open Sky & Pool

Find the app in `assets/practice-light` beside this skill in the shared bundle. When working in the source project, use its top-level `practice-light` directory. Open the browser and start the app from the learner’s computer. The page is served locally, and an agent running only in the cloud cannot control the learner’s bulb through this setup.

1. Use Node.js 22 or later. For the browser app, run `node server.mjs` in the app directory as a process that stays running. The browser app needs no package install. If Node is missing, handle the installation through an available, authorized method on the learner’s computer. Ask the learner only for an action the agent genuinely cannot perform.
2. For the on-screen light, start the process without WIZ_HOST, WIZ_ALLOW_WRITES, or WIZ_RGB in its environment. For the real bulb, pass the confirmed WIZ_HOST to the process and first use WIZ_ALLOW_WRITES=0. Set WIZ_RGB=1 only after the learner confirms the bulb offers colors in the WiZ app.
3. Open http://127.0.0.1:4317/ and check `GET /light` shows the intended mode and a power state. Reuse an existing app process if its target and mode are verified. If computer control was requested and the real bulb responded, start the same server with WIZ_ALLOW_WRITES=1 so the learner can use the controls.
4. Give the learner [Open Sky & Pool](http://127.0.0.1:4317/). Tell them whether it is connected to their WiZ bulb or an on-screen light, and give one thing to try. For a color bulb, ask them to tap a color in the pool and choose **Set light**. Leave the process running while they try it. Explain that the page works while their computer and the app stay on and awake.

If port 4317 is occupied, identify the process. Stop it only when it belongs to this workflow and changing it is in scope. If local access is unavailable, give the learner the specific blocker and use the WiZ phone app or the on-screen controller where possible. For another device or an always-on computer, help with a separate private setup when asked.

## Color on the computer page

Use WIZ_RGB=1 when launching the local lab for a real bulb the learner has identified as RGB. A color picker in that bulb’s WiZ controls also confirms it. Simulation supports color. Drag above the horizon for warmer or cooler white. Tap a pool color to choose it, or drag through the pool to blend colors. Drag the horizon itself to give the sky or pool more room. Use **Brightness** at the right or turn the active light’s rim. With the field focused, use arrow keys to move and plus or minus for brightness. The page opens in **Preview**. **Set light** applies the preview, and **Reset** returns it to the confirmed setting. Selecting **Live** sends new adjustments to the bulb as the learner makes them. **Warm white** in the scene row uses the bulb’s white light at 2700 K.

When using the lab API, PUT /light accepts a standalone on Boolean or a setting with at most one of rgb (r, g, b integers from 0 to 255 with at least one above zero), temperatureKelvin (2200 through 6500), or preset (red, amber, green, blue, purple, their soft- variants such as soft-purple, or warm-white). A setting can also include brightness (an integer from 10 through 100), including brightness on its own. GET /light includes brightness when the bulb reports it. Agent tools retain get_light, set_light, and set_color. Check supportsColor before using the color tool. Report only settings the lamp confirms.

## Verification and optional agent tools

The browser app is served over loopback and needs no package install. In the app folder, run `npm ci` and `npm test` only when testing or setting up the optional MCP tools. The test suite starts a simulator on port 4317. Use TEST_CHROME with the path of a locally available Chrome or Chromium executable for the browser checks. Keep live bulb settings out of the test run and restore a running controller afterward if you stopped it for testing.

For the optional local MCP adapter, install its dependencies with `npm ci --omit=dev`. When the learner asks to use the tools, register the stdio adapter with `codex mcp add wiz-practice-light -- node <absolute-path-to-mcp.mjs>`, replacing the placeholder with the actual path as one argument. Check registration with `codex mcp list`. The app must be running for the adapter to read or act. [Codex MCP setup](https://developers.openai.com/codex/mcp)
