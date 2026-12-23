# Entropy Swarm

Entropy Swarm is a Google Antigravity plugin that turns one question into **three distinct ideas**, ranked by how well they fit your goal. Each idea comes with a short explanation of how it works, why it fits, and its main trade-off.

Use it when you keep getting variations of the same answer. Several AI agents tackle your question independently, each from a different perspective and with a different creative prompt. A separate reviewer picks the strongest options. When available, the plugin uses Gemini, Claude, and GPT together.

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
/entropy-swarm How can we help new developers ship their first change on day one? taboo: more documentation, video tutorials
```

Review the suggested models and thinking levels, then click **Launch Swarm**. If your client doesn’t support inline apps, choose your models in chat instead.

The `taboo:` list tells the agents which answers you’ve already ruled out. Add `auto` after `/entropy-swarm` to skip the model picker.

## Choose a mode

**Entropy** means variety in how agents approach your question. Use `/entropy-swarm quick` for a fast pass, `/entropy-swarm` for High, or `/entropy-swarm max` for the widest exploration.

| Feature | 🟢 Quick | 🟡 High (default) | 🔴 Max |
| :--- | :--- | :--- | :--- |
| Idea-generating agents | 3 | 3 | 5 |
| Independent reviewer | 1 | 1 | 1 |
| First-round ideas per agent | 2 | 3 | 3 |
| **Initial ideas** | **6** | **9** | **15** |
| Agents work independently in round one | ✅ | ✅ | ✅ |
| Distinct perspectives matched to the topic | ✅ | ✅ | ✅ |
| Unrelated fields each agent draws from | 1 | 1 | 2 combined |
| Obvious answers ruled out upfront | ✅ | ✅ | ✅ |
| Radical constraints | ❌ | ✅ | ✅ |
| Unconventional creative prompts | ❌ | ✅ | ✅ |
| New scenario or time horizon | ❌ | ❌ | ✅ |
| Agents build on each other’s ideas | ❌ | Optional, targeted | All agents |
| Extra ideas per agent | 0 | 1 if requested by reviewer | 2 hybrids |
| Push a peer’s idea beyond a limiting assumption | ❌ | ❌ | ✅ |
| **Final shortlist** | **3** | **3** | **3** |
| Relative token use | Low | Medium | Highest |
| Relative run time | Fastest | Moderate | Longest |

Counts assume the default team size. Token use and run time are estimates and vary with model choice and thinking level.

## Example prompts

**Engineering** — explore a problem under a hard constraint:

```text
/entropy-swarm quick How can we spot slow database queries without collecting more logs?
```

**Product** — find alternatives to a familiar tactic:

```text
/entropy-swarm How can we let teams try our paid features without a free trial?
```

**Workshops** — rethink the format:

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
