# flutter

Two skills for Flutter work. `designer` makes Claude give a screen a look of its own instead of default Material.
`interact` teaches it to drive your app on an Android emulator or phone. It is for Flutter developers who let Claude
build and check screens.

## Install

```sh
claude plugin marketplace add I-T-It/claude-robomods
claude plugin install flutter@robomods --scope user
```

Run `/reload-plugins` in an open session.

`designer` needs a Flutter project and nothing else. `interact` needs:

- the Flutter SDK, `adb` and an Android emulator or device
- preferably the `flutter-mcp-toolkit` command line tool, with the `mcp_toolkit` package set up in your app
- otherwise the Dart MCP server, which can drive one device per session

To turn it off or remove it, then run `/reload-plugins` again:

```sh
claude plugin disable flutter@robomods
claude plugin uninstall flutter@robomods
```

## Skills

| Skill | What it does |
| --- | --- |
| `/flutter:designer <what to build>` | Plans colours, type, layout and one standout element for your subject, checks the plan for generic choices, then writes the widgets |
| `/flutter:interact <what to check>` | Loads the notes on launching, driving and reloading your app on a device |

There are no other commands and no hooks. Claude also loads a skill by itself when your request fits, for example
`interact` before its first `adb` or emulator command.

## What to expect

### A new screen

```text
/flutter:designer the home screen of a tide table app
```

Before any code you get a short plan:

- 4 to 6 named colours and where each goes in the `ColorScheme`
- the typefaces and a type scale
- the layout in a sentence, with a wireframe in plain text
- one element the screen will be remembered by

It then checks the plan against two looks that generated apps tend to share: cream with a serif and terracotta, and
the purple seed colour with default Roboto. If your brief does not ask for one of those, it picks something else. The
code takes its colours and text styles from the theme.

### Trying the app on an emulator

```text
Check on the emulator that the login button works.
```

Claude starts the app, then finds and taps the button by what it is, not by where it is on screen. With
`flutter-mcp-toolkit` you see commands like these:

```text
flutter run -t lib/main.dart -d <device> --print-dtd
flutter-mcp-toolkit doctor --json --target "<ws-uri>" --timeout-ms 5000
flutter-mcp-toolkit exec --name semantic_snapshot --args '{"connection":{"uri":"<ws-uri>"}}'
flutter-mcp-toolkit exec --name tap_widget --args '{"connection":{"uri":"<ws-uri>"},"ref":"s_6"}'
```

The skill allows tapping by screen coordinate only in a few cases it names, such as a system permission dialog. When
Claude hits a new one, it is told to say so and ask you first.

### A change while the app runs

```text
kill -SIGUSR1 $(cat /tmp/flutter.pid)

Reloaded 5 of 3063 libraries in 822ms
```

Claude hot reloads with a signal instead of building the app again, so you stay on the screen you were on.

## Settings, data and cost

There are no settings and nothing is stored.

The two skill descriptions add about 470 tokens to every session. Using `designer` adds about 4,000 tokens and
`interact` about 10,000. These are Claude Code's estimates (`claude plugin details flutter@robomods`).

## Known limits

- `interact` covers Android. It says nothing about iOS, web or desktop targets.
- The hot reload signals need Linux or macOS.
- Its notes come from real sessions, so some depend on the Flutter version and the emulator. Claude should still check
  what happened on screen after each step.
- The skill tells Claude to add new findings to its own file. In an installed copy, a later update replaces that file.
