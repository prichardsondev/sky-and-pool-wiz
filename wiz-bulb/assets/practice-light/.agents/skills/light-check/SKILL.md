---
name: light-check
description: Read or explicitly change the power and color of Practice Light using the lab’s get_light, set_light, and set_color MCP tools.
---

Use get_light first. Report the observed state of the light. Call set_light only when the user specifically asks to turn it on or off.

When the user asks for a color change and supportsColor is true, use set_color with a specific RGB value or a preset. Presets include Red, Amber, Green, Blue, Purple, and Warm white. For requests such as “soft purple,” use the corresponding soft preset, such as soft-purple. A color change turns the light on. Ask about the shade if the user’s request is unclear.

Read again with get_light and report what the light confirms. If a tool fails or the bulb reports an unexpected setting, report the result and help the user check the local lab.
