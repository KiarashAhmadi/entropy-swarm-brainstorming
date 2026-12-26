# Entropy Swarm

Entropy Swarm is a Google Antigravity plugin that turns one question into **three distinct ideas**, ranked by how well they fit your goal. Each idea comes with a short explanation of how it works, why it fits, and its main trade-off.

Use it when you want more than one angle on a question. By default, **Quick** mode asks Gemini, Claude, and GPT independently with no added prompt tricks and makes sure their three ideas don’t overlap. When you want to push further, **High** and **Max** add distinct perspectives, creative prompts, taboo lists, and recombination.

## Try it in Antigravity

You’ll need Antigravity with `/swarm` support and Python 3.10+. No extra Python packages are required.

For a fresh install on macOS or Linux with the GitHub CLI (`gh`), run:

```bash
gh repo clone KiarashAhmadi/entropy-swarm-brainstorming
cd entropy-swarm-brainstorming
mkdir -p ~/.gemini/config/plugins
cp -R plugins/entropy-swarm ~/.gemini/config/plugins/
```

Enable **Entropy Swarm** in Antigravity’s Plugins settings, then open a new chat and send:

```text
/entropy-swarm How can we help new developers ship their first change on day one?
```

Review the suggested models and thinking levels, then click **Launch Swarm**. Your last launched mode, models, thinking levels, and reviewer are remembered automatically for the next time you open the selector (skipping any that are currently unavailable). If your client doesn’t support inline apps, choose your models in chat instead.

Add `auto` after `/entropy-swarm` to skip the model picker. In **High** and **Max** modes, you can also add `taboo: ...` to rule out obvious answers upfront.

## Choose a mode

**Entropy** means how much extra creative push the agents get. Use `/entropy-swarm` for Quick (default, zero added entropy), `/entropy-swarm high` for light entropy, or `/entropy-swarm max` for the widest exploration.

| Feature | 🟢 Quick (default) | 🟡 High | 🔴 Max |
| :--- | :--- | :--- | :--- |
| Idea-generating agents | 3 (min 3) | 3 (min 1) | 5 (min 2) |
| Independent reviewer | 1 | 1 | 1 |
| First-round ideas per agent | 1 | 3 | 3 |
| **Initial ideas** | **3** | **9** | **15** |
| Agents work independently in round one | ✅ | ✅ | ✅ |
| Distinct perspectives matched to the topic | ❌ | ✅ | ✅ |
| Unrelated fields each agent draws from | 0 | 1 | 2 combined |
| Obvious answers & cliché traps ruled out | ❌ | ✅ | ✅ (all) |
| Radical constraints | ❌ | ❌ | ✅ |
| Unconventional creative prompts | ❌ | ❌ | ✅ |
| New scenario or time horizon | ❌ | ❌ | ✅ |
| Duplicate check & redo if ideas match | ✅ (up to 2 retries) | ❌ | ❌ |
| Agents build on each other’s ideas | ❌ | Optional, targeted | All agents |
| Extra ideas per agent | 0 | 1 if requested by reviewer | 2 hybrids |
| Push a peer’s idea beyond a limiting assumption | ❌ | ❌ | ✅ |
| **Final shortlist** | **3** | **3** | **3** |
| Relative token use | Lowest | Medium | Highest |
| Relative run time | Fastest | Moderate | Longest |

Counts assume the default team size. Token use and run time are estimates and vary with model choice and thinking level.

## Example prompts

**Engineering (Quick — default)** — compare three independent models directly:

```text
/entropy-swarm How can we spot slow database queries without collecting more logs?
```

**Product (High)** — add light entropy with perspectives, an unrelated field, and banned clichés:

```text
/entropy-swarm high How can we let teams try our paid features without a free trial? taboo: tiered freemium
```

**Workshops (Max)** — rethink the format with full multi-stage exploration:

```text
/entropy-swarm max Design a 30-minute architecture workshop where customers make the decisions. No slides.
```

## Work with the shortlist

**Compare** two ideas side by side or **Copy brief** to share one. You can also follow up without restarting the swarm:

- **Refine** an idea with a new constraint, like “Make it work with one engineer.”
- **Combine** two ideas and choose which one to replace.
- **Challenge** an idea to uncover its weakest assumption and get a low-cost way to test it.
- **Surprise me** replaces one idea and keeps the other two.

See the [plugin guide](plugins/entropy-swarm/README.md) for more options, including worker count, model selection, and custom prompts.

<details>
<summary>Developing and testing locally</summary>

To use the workspace copy instead of installing globally, create `.agents/plugins.json` at the repository root. If it already exists, add the entry to its `entries` array.

```json
{
  "entries": [
    { "path": "plugins", "include_only": ["entropy-swarm"] }
  ]
}
```

Start a new Antigravity session in this repository. The workspace copy takes priority over the global install. Remove the entry to switch back.

From the repository root, run `make test` for the test suite (browser tests use Google Chrome), `make lenses` to list the available perspectives, or `make demo` to sample the creative prompts without launching a swarm.

</details>

## License

Copyright 2026 Kiarash Ahmadi. Licensed under the [Apache License 2.0](LICENSE).

Icons in the model selector are from Google’s [Material Symbols Rounded](https://github.com/google/material-design-icons), licensed under the Apache License 2.0.
