from __future__ import annotations

import copy
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
PLUGIN_ROOT = REPO_ROOT / "plugins" / "entropy-swarm"
DRAW_SCRIPT = PLUGIN_ROOT / "skills" / "entropy-swarm" / "scripts" / "draw_entropy.py"
APP_URI = "ui://entropy-swarm/model-selector.html"
SHORTLIST_APP_URI = "ui://entropy-swarm/shortlist.html"
APP_MIME_TYPE = "text/html;profile=mcp-app"

SYNTHETIC_MODELS = {
    "models": [
        "gemini-test-1-high",
        "gemini-test-1-medium",
        "claude-test-1-high",
        "gpt-test-1-high",
        "gpt-test-exhausted-high",
    ],
    "display_names": {
        "gemini-test-1-high": "Gemini Test 1 (High)",
        "gemini-test-1-medium": "Gemini Test 1 (Medium)",
        "claude-test-1-high": "Claude Test 1 (High)",
        "gpt-test-1-high": "GPT Test 1 (High)",
        "gpt-test-exhausted-high": "GPT Test Exhausted (High)",
    },
    "quotas": {
        "gemini-test-1-high": {"quota_remaining": "90%"},
        "gemini-test-1-medium": {"quota_remaining": "90%"},
        "claude-test-1-high": {"quota_remaining": "80%"},
        "gpt-test-1-high": {"quota_remaining": "75%"},
        "gpt-test-exhausted-high": {"quota_remaining": "0%"},
    },
}


def make_valid_shortlist_args(**overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "goal": "Find the cause of a slow database request without adding production load",
        "favoriteId": "twin",
        "ideas": [
            {
                "id": "twin",
                "title": "Find its fast twin",
                "summary": "Compare existing traces of a slow request and a nearly identical fast one to pinpoint where timings diverge.",
                "how": "Pull an existing trace for a slow request and match it against a recent fast trace on the same endpoint and tenant shape, then diff span durations and row counts side by side.",
                "fit": "Uses telemetry you already collect, adding zero production load while isolating the slow step faster than reproducing traffic elsewhere.",
                "tradeoff": "Depends on having comparable fast traces; rare endpoints or cold-cache outliers may not have a clean twin.",
            },
            {
                "id": "replay",
                "title": "Replay in staging",
                "summary": "Replay the slow request in staging and remove one database call at a time until latency drops.",
                "how": "Capture the request parameters, run them against a staging snapshot, and drop individual queries in sequence to measure each call's contribution.",
                "fit": "Avoids touching production while giving direct causal proof of which database interaction slows the request.",
                "tradeoff": "Staging data skew and cache warmth can hide production lock contention or plan regressions.",
            },
            {
                "id": "change",
                "title": "Trace the change",
                "summary": "Align the first latency spike with recent query plan, schema, or deployment changes to narrow the search.",
                "how": "Plot the onset of tail latency against recent migrations, index updates, and release commits, then inspect only the queries touched in that window.",
                "fit": "Works entirely from existing logs and deployment history with no extra runtime instrumentation.",
                "tradeoff": "Less effective for gradual data-growth slowdowns that have no single triggering deploy.",
            },
        ],
    }
    payload.update(overrides)
    return payload


class TestPluginBundle(unittest.TestCase):
    def test_manifest_and_bundle_files(self) -> None:
        manifest_path = PLUGIN_ROOT / "plugin.json"
        self.assertTrue(manifest_path.is_file(), "plugin.json is missing")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.assertEqual(manifest.get("name"), "entropy-swarm")
        self.assertEqual(manifest.get("version"), "0.2.0")

        logo_rel = manifest.get("logo")
        self.assertIsInstance(logo_rel, str)
        self.assertFalse(Path(logo_rel).is_absolute(), "logo path must be relative")
        self.assertTrue((PLUGIN_ROOT / logo_rel).is_file(), f"logo file missing: {logo_rel}")

        self.assertTrue(DRAW_SCRIPT.is_file())
        self.assertTrue(
            bool(DRAW_SCRIPT.stat().st_mode & stat.S_IXUSR),
            "draw_entropy.py should retain executable permission",
        )
        self.assertTrue((PLUGIN_ROOT / "skills" / "entropy-swarm" / "SKILL.md").is_file())
        self.assertTrue((PLUGIN_ROOT / "skills" / "entropy-swarm" / "references" / "decks.json").is_file())
        self.assertTrue((PLUGIN_ROOT / "skills" / "entropy-swarm" / "references" / "worker-briefs.md").is_file())
        self.assertTrue((PLUGIN_ROOT / "mcp" / "model-selector.html").is_file())
        self.assertTrue((PLUGIN_ROOT / "mcp" / "shortlist.html").is_file())

    def test_mcp_config_entries(self) -> None:
        mcp_config_path = PLUGIN_ROOT / "mcp_config.json"
        self.assertTrue(mcp_config_path.is_file(), "mcp_config.json is missing")
        cfg = json.loads(mcp_config_path.read_text(encoding="utf-8"))

        selector = cfg.get("mcpServers", {}).get("selector")
        self.assertIsInstance(selector, dict)
        self.assertTrue(selector.get("command"))
        args = selector.get("args", [])
        self.assertIsInstance(args, list)

        resolved_args = [arg.replace("${PLUGIN_ROOT}", str(PLUGIN_ROOT)) for arg in args]
        script_paths = [Path(arg) for arg in resolved_args if arg.endswith(".py")]
        self.assertEqual(len(script_paths), 1)
        self.assertTrue(script_paths[0].is_file(), f"MCP server script missing: {script_paths[0]}")

        tools = selector.get("tools", {})
        self.assertTrue(tools.get("open_model_selector", {}).get("eager"))
        self.assertTrue(tools.get("present_shortlist", {}).get("eager"))


class TestDrawEntropyCLI(unittest.TestCase):
    def run_cli(self, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, str(DRAW_SCRIPT), *args],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )

    def test_lenses_catalog_json(self) -> None:
        proc = self.run_cli("--mode", "lenses", "--json")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        lenses = json.loads(proc.stdout)
        self.assertIsInstance(lenses, list)
        self.assertGreaterEqual(len(lenses), 5)
        ids = [item["id"] for item in lenses]
        self.assertEqual(len(ids), len(set(ids)), "lens IDs must be unique")
        for item in lenses:
            self.assertTrue(item.get("title"))
            self.assertTrue(item.get("directive"))

    def test_default_level_is_quick_and_workers_is_three(self) -> None:
        proc = self.run_cli(
            "--mode",
            "brainstorm",
            "--seed",
            "421337",
            "--json",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertEqual(payload["workers"], 3)
        self.assertEqual(payload["level"], "quick")
        self.assertEqual(payload["ideas_per_worker"], 1)
        self.assertEqual(payload["extra_round_policy"], "dedup_only")
        self.assertEqual(payload["max_dedup_retries"], 2)
        self.assertEqual(payload["hybrids_per_worker"], 0)
        self.assertFalse(payload["include_ambition_bounce"])
        self.assertEqual(payload["cliche_traps"], [])
        self.assertEqual(
            payload["seats"],
            [
                {"seat": 1, "name": "ideator-1"},
                {"seat": 2, "name": "ideator-2"},
                {"seat": 3, "name": "ideator-3"},
            ],
        )

        md_proc = self.run_cli("--mode", "brainstorm", "--seed", "421337")
        self.assertEqual(md_proc.returncode, 0, md_proc.stderr)
        self.assertIn("`dedup_only`", md_proc.stdout)
        self.assertIn("Max dedup retries", md_proc.stdout)
        self.assertNotIn("Default Cliché Traps", md_proc.stdout)
        self.assertNotIn("Alien domain", md_proc.stdout)
        self.assertNotIn("Directive", md_proc.stdout)

    def test_quick_rejects_lenses(self) -> None:
        proc = self.run_cli(
            "--mode",
            "brainstorm",
            "--level",
            "quick",
            "--lenses",
            "economist,anthropologist,outlier",
            "--json",
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("Quick mode does not use cognitive lenses", proc.stderr)

    def test_mode_metadata_across_levels(self) -> None:
        expected = {
            "quick": {
                "ideas_per_worker": 1,
                "extra_round_policy": "dedup_only",
                "max_dedup_retries": 2,
                "hybrids_per_worker": 0,
                "include_ambition_bounce": False,
            },
            "high": {
                "ideas_per_worker": 3,
                "extra_round_policy": "reviewer_optional",
                "hybrids_per_worker": 1,
                "include_ambition_bounce": False,
            },
            "max": {
                "ideas_per_worker": 3,
                "extra_round_policy": "full",
                "hybrids_per_worker": 2,
                "include_ambition_bounce": True,
            },
        }
        for level, expected_meta in expected.items():
            with self.subTest(level=level):
                base_args = [
                    "--mode",
                    "brainstorm",
                    "--level",
                    level,
                    "--seed",
                    "421337",
                ]
                if level != "quick":
                    base_args.extend(["--lenses", "economist,anthropologist,outlier"])

                proc = self.run_cli(*base_args, "--json")
                self.assertEqual(proc.returncode, 0, proc.stderr)
                payload = json.loads(proc.stdout)
                for key, value in expected_meta.items():
                    self.assertEqual(payload.get(key), value, f"{level}: {key}")

                md_proc = self.run_cli(*base_args)
                self.assertEqual(md_proc.returncode, 0, md_proc.stderr)
                self.assertIn(expected_meta["extra_round_policy"], md_proc.stdout)

    def test_explicit_workers_five_override(self) -> None:
        lenses_proc = self.run_cli("--mode", "lenses", "--json")
        self.assertEqual(lenses_proc.returncode, 0, lenses_proc.stderr)
        lens_ids = [item["id"] for item in json.loads(lenses_proc.stdout)[:5]]
        self.assertEqual(len(lens_ids), 5)

        proc = self.run_cli(
            "--mode",
            "brainstorm",
            "--workers",
            "5",
            "--lenses",
            ",".join(lens_ids),
            "--level",
            "max",
            "--seed",
            "421337",
            "--json",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertEqual(payload["workers"], 5)
        self.assertEqual(len(payload["seats"]), 5)
        self.assertEqual([seat["name"] for seat in payload["seats"]], lens_ids)
        self.assertEqual(len(payload["cliche_traps"]), 8)
        for seat in payload["seats"]:
            self.assertEqual(len(seat["alien_domains"]), 2)
            self.assertIn("radical_constraint", seat)
            self.assertIn("oblique_provocation", seat)
            self.assertIn("horizon", seat)

    def test_brainstorm_repeatable_seed_and_deterministic_draw_regression(self) -> None:
        cli_args = (
            "--mode",
            "brainstorm",
            "--workers",
            "3",
            "--lenses",
            "economist,anthropologist,outlier",
            "--level",
            "high",
            "--seed",
            "421337",
            "--json",
        )
        run_a = self.run_cli(*cli_args)
        run_b = self.run_cli(*cli_args)
        self.assertEqual(run_a.returncode, 0, run_a.stderr)
        self.assertEqual(run_b.returncode, 0, run_b.stderr)
        self.assertEqual(run_a.stdout, run_b.stdout)

        payload = json.loads(run_a.stdout)
        self.assertEqual(payload["mode"], "brainstorm")
        self.assertEqual(payload["seed"], 421337)
        self.assertEqual(payload["workers"], 3)
        self.assertEqual(
            [seat["name"] for seat in payload["seats"]],
            ["economist", "anthropologist", "outlier"],
        )
        # Slimmer High: 1 alien domain + 6 cliché traps, no constraints/provocations/horizon.
        self.assertEqual(len(payload["cliche_traps"]), 6)
        self.assertEqual(
            payload["cliche_traps"][0],
            '"Two-sided marketplace connecting X and Y" without a novel clearing mechanism',
        )
        self.assertEqual(
            payload["seats"][0]["alien_domains"],
            ["Medieval guild masterpiece exams (earning autonomy by shipping one inspected canonical work)"],
        )
        for seat in payload["seats"]:
            self.assertEqual(len(seat["alien_domains"]), 1)
            self.assertNotIn("radical_constraint", seat)
            self.assertNotIn("oblique_provocation", seat)
            self.assertNotIn("horizon", seat)
        self.assertEqual(
            payload["seats"][1]["alien_domains"],
            ["CRISPR bacterial spacer archives (storing compact snippets of past invaders as future immune keys)"],
        )
        self.assertEqual(
            payload["seats"][2]["alien_domains"],
            ["Wildfire prescribed controlled burns (scheduling tiny intentional losses to prevent catastrophic collapse)"],
        )

        # Max deterministic draw retains 2 alien domains, constraint, provocation, horizon, and all 8 clichés.
        max_proc = self.run_cli(
            "--mode",
            "brainstorm",
            "--workers",
            "3",
            "--lenses",
            "economist,anthropologist,outlier",
            "--level",
            "max",
            "--seed",
            "421337",
            "--json",
        )
        self.assertEqual(max_proc.returncode, 0, max_proc.stderr)
        max_payload = json.loads(max_proc.stdout)
        self.assertEqual(len(max_payload["cliche_traps"]), 8)
        self.assertEqual(
            max_payload["cliche_traps"][0],
            "Gamification with points, badges, streaks, or generic leaderboards",
        )
        self.assertEqual(
            max_payload["seats"][0]["radical_constraint"],
            "Must require two independent strangers to agree before anything takes effect",
        )
        self.assertEqual(
            max_payload["seats"][0]["oblique_provocation"],
            "If you had to charge 100x more — or pay users to touch it — what changes first?",
        )
        self.assertEqual(
            max_payload["seats"][0]["horizon"],
            "Assume the core interaction happens live in front of an audience of 20 peers",
        )

    def test_duplicate_lenses_rejected(self) -> None:
        proc = self.run_cli(
            "--mode",
            "brainstorm",
            "--level",
            "high",
            "--workers",
            "3",
            "--lenses",
            "economist,economist,outlier",
            "--seed",
            "421337",
            "--json",
        )
        self.assertNotEqual(proc.returncode, 0)

    def test_mutate_excludes_own_post_for_three_plus_items(self) -> None:
        proc = self.run_cli(
            "--mode",
            "mutate",
            "--items",
            "economist:#4,anthropologist:#5,outlier:#6,inverter:#7",
            "--seed",
            "421337",
            "--json",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertEqual(payload["mode"], "mutate")
        assignments = payload["assignments"]
        self.assertEqual(len(assignments), 4)

        own_seq_by_worker = {
            "economist": "#4",
            "anthropologist": "#5",
            "outlier": "#6",
            "inverter": "#7",
        }
        operators = []
        for entry in assignments:
            worker = entry["worker"]
            own_seq = own_seq_by_worker[worker]
            src_a = entry["source_a"]
            src_b = entry["source_b"]
            self.assertNotEqual(src_a["author"], worker)
            self.assertNotEqual(src_b["author"], worker)
            self.assertNotEqual(src_a["seq"], own_seq)
            self.assertNotEqual(src_b["seq"], own_seq)
            self.assertNotEqual(src_a["seq"], src_b["seq"])
            operators.append(entry["operator_id"])
        self.assertEqual(len(operators), len(set(operators)))


class TestMcpSelectorServer(unittest.TestCase):
    def run_server(
        self,
        requests: list[dict[str, Any]],
        extra_env: dict[str, str | None] | None = None,
        initial_last_selection: dict[str, Any] | None = None,
        data_dir: str | Path | None = None,
    ) -> tuple[subprocess.CompletedProcess[str], dict[Any, dict[str, Any]], list[str]]:
        cfg = json.loads((PLUGIN_ROOT / "mcp_config.json").read_text(encoding="utf-8"))
        selector_cfg = cfg["mcpServers"]["selector"]
        stdin_payload = "\n".join(json.dumps(req) for req in requests) + "\n"

        tmp_ctx = tempfile.TemporaryDirectory(prefix="entropy-swarm-test-") if data_dir is None else None
        resolved_data_dir = str(data_dir) if data_dir is not None else tmp_ctx.name
        try:
            if initial_last_selection is not None:
                (Path(resolved_data_dir) / "last_selection.json").write_text(
                    json.dumps(initial_last_selection),
                    encoding="utf-8",
                )
            raw_command = selector_cfg["command"]
            command = sys.executable if raw_command in ("python", "python3") else raw_command
            resolved_args = [
                arg.replace("${PLUGIN_ROOT}", str(PLUGIN_ROOT)).replace("${PLUGIN_DATA}", resolved_data_dir)
                for arg in selector_cfg["args"]
            ]

            env = os.environ.copy()
            env.pop("ENTROPY_SWARM_SELECTOR_HTML", None)
            env.pop("ENTROPY_SWARM_SHORTLIST_HTML", None)
            for k, v in selector_cfg.get("env", {}).items():
                env[k] = str(v).replace("${PLUGIN_ROOT}", str(PLUGIN_ROOT)).replace("${PLUGIN_DATA}", resolved_data_dir)
            if extra_env:
                for k, v in extra_env.items():
                    if v is None:
                        env.pop(k, None)
                    else:
                        env[k] = v

            proc = subprocess.run(
                [command, *resolved_args],
                input=stdin_payload,
                capture_output=True,
                text=True,
                env=env,
                timeout=15,
                check=False,
            )
            data_path = Path(resolved_data_dir)
            data_files = sorted(str(p.relative_to(data_path)) for p in data_path.rglob("*")) if data_path.is_dir() else []
        finally:
            if tmp_ctx is not None:
                tmp_ctx.cleanup()

        self.assertEqual(proc.returncode, 0, proc.stderr)
        lines = [line for line in proc.stdout.splitlines() if line.strip()]
        responses = {msg["id"]: msg for msg in (json.loads(line) for line in lines)}
        return proc, responses, data_files

    def test_stdio_jsonrpc_tools_resources_and_quota_filtering(self) -> None:
        requests = [
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "test"}},
            },
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
            {"jsonrpc": "2.0", "id": 3, "method": "resources/list", "params": {}},
            {"jsonrpc": "2.0", "id": 4, "method": "resources/read", "params": {"uri": APP_URI}},
            {"jsonrpc": "2.0", "id": 5, "method": "resources/read", "params": {"uri": SHORTLIST_APP_URI}},
            {
                "jsonrpc": "2.0",
                "id": 6,
                "method": "resources/read",
                "params": {"uri": "ui://entropy-swarm/unknown.html"},
            },
            {
                "jsonrpc": "2.0",
                "id": 7,
                "method": "tools/call",
                "params": {
                    "name": "open_model_selector",
                    "arguments": {
                        "topic": "Distributed cache invalidation",
                        "models_json": json.dumps(SYNTHETIC_MODELS),
                        "level": "high",
                        "workers": 3,
                        "effort": "high",
                    },
                },
            },
        ]
        _, responses, _ = self.run_server(requests)
        self.assertEqual(len(responses), 7)

        # 1. initialize
        init_res = responses[1]["result"]
        self.assertEqual(init_res["protocolVersion"], "2025-11-25")
        self.assertEqual(init_res["serverInfo"]["name"], "entropy-swarm-selector")
        self.assertEqual(init_res["serverInfo"]["version"], "0.2.0")

        # 2. tools/list
        tools_by_name = {t["name"]: t for t in responses[2]["result"]["tools"]}
        self.assertIn("open_model_selector", tools_by_name)
        self.assertIn("save_selection", tools_by_name)
        self.assertIn("present_shortlist", tools_by_name)
        self.assertEqual(
            tools_by_name["open_model_selector"]["inputSchema"]["properties"]["level"]["enum"],
            ["quick", "high", "max"],
        )
        self.assertEqual(
            tools_by_name["save_selection"]["inputSchema"]["properties"]["level"]["enum"],
            ["quick", "high", "max"],
        )
        shortlist_meta = tools_by_name["present_shortlist"]["_meta"]["ui"]
        self.assertEqual(shortlist_meta["resourceUri"], SHORTLIST_APP_URI)
        self.assertIn("model", shortlist_meta["visibility"])
        self.assertIn("app", shortlist_meta["visibility"])

        # 3. resources/list
        resources = {r["uri"]: r for r in responses[3]["result"]["resources"]}
        self.assertIn(APP_URI, resources)
        self.assertIn(SHORTLIST_APP_URI, resources)
        self.assertEqual(resources[APP_URI]["mimeType"], APP_MIME_TYPE)
        self.assertEqual(resources[SHORTLIST_APP_URI]["mimeType"], APP_MIME_TYPE)

        # 4. resources/read model-selector.html
        sel_contents = responses[4]["result"]["contents"]
        self.assertEqual(len(sel_contents), 1)
        self.assertEqual(sel_contents[0]["uri"], APP_URI)
        self.assertEqual(sel_contents[0]["mimeType"], APP_MIME_TYPE)
        self.assertEqual(
            sel_contents[0]["_meta"],
            {"ui": {"prefersBorder": True}, "com.google.antigravity/ui": {"scrollable": False}},
        )
        expected_sel_html = (PLUGIN_ROOT / "mcp" / "model-selector.html").read_text(encoding="utf-8")
        self.assertEqual(sel_contents[0]["text"], expected_sel_html)

        # 5. resources/read shortlist.html
        sl_contents = responses[5]["result"]["contents"]
        self.assertEqual(len(sl_contents), 1)
        self.assertEqual(sl_contents[0]["uri"], SHORTLIST_APP_URI)
        self.assertEqual(sl_contents[0]["mimeType"], APP_MIME_TYPE)
        self.assertEqual(
            sl_contents[0]["_meta"],
            {"ui": {"prefersBorder": True}, "com.google.antigravity/ui": {"scrollable": False}},
        )
        expected_sl_html = (PLUGIN_ROOT / "mcp" / "shortlist.html").read_text(encoding="utf-8")
        self.assertEqual(sl_contents[0]["text"], expected_sl_html)

        # 6. resources/read unknown URI rejected with error
        self.assertIn("error", responses[6])
        self.assertNotIn("result", responses[6])

        # 7. tools/call open_model_selector quota filtering
        call_res = responses[7]["result"]
        self.assertFalse(call_res.get("isError", False))
        structured = call_res["structuredContent"]
        self.assertEqual(structured["topic"], "Distributed cache invalidation")
        self.assertEqual(structured["families"], ["Gemini", "Claude", "GPT"])
        self.assertEqual(structured["excludedExhausted"], ["gpt-test-exhausted-high"])

        catalog_ids = {lvl["id"] for model in structured["catalog"] for lvl in model["levels"]}
        self.assertIn("gemini-test-1-high", catalog_ids)
        self.assertIn("claude-test-1-high", catalog_ids)
        self.assertIn("gpt-test-1-high", catalog_ids)
        self.assertNotIn("gpt-test-exhausted-high", catalog_ids)

    def test_open_model_selector_default_level_workers_and_legacy_balanced(self) -> None:
        requests = [
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "open_model_selector",
                    "arguments": {
                        "topic": "Default omitted level",
                        "models_json": json.dumps(SYNTHETIC_MODELS),
                    },
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {
                    "name": "open_model_selector",
                    "arguments": {
                        "topic": "Legacy balanced alias",
                        "models_json": json.dumps(SYNTHETIC_MODELS),
                        "level": "balanced",
                    },
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "open_model_selector",
                    "arguments": {
                        "topic": "Level defaults",
                        "models_json": json.dumps(SYNTHETIC_MODELS),
                        "level": "quick",
                    },
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "open_model_selector",
                    "arguments": {
                        "topic": "Level defaults",
                        "models_json": json.dumps(SYNTHETIC_MODELS),
                        "level": "high",
                    },
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "open_model_selector",
                    "arguments": {
                        "topic": "Level defaults",
                        "models_json": json.dumps(SYNTHETIC_MODELS),
                        "level": "max",
                    },
                },
            },
        ]
        _, responses, _ = self.run_server(
            requests,
            initial_last_selection={
                "ideators": ["gemini-test-1-high", "claude-test-1-high", "gpt-test-1-high"],
                "escalator": "gemini-test-1-high",
                "level": "balanced",
            },
        )

        expected = (
            (1, "quick", 3),
            (2, "quick", 3),
            (3, "quick", 3),
            (4, "high", 3),
            (5, "max", 5),
        )
        for req_id, expected_level, expected_workers in expected:
            with self.subTest(req_id=req_id, expected_level=expected_level, expected_workers=expected_workers):
                res = responses[req_id]["result"]
                self.assertFalse(res.get("isError", False))
                structured = res["structuredContent"]
                self.assertEqual(structured["level"], expected_level)
                self.assertEqual(structured["workers"], expected_workers)
                self.assertEqual(set(structured["modeSelections"].keys()), {"quick", "high", "max"})
                self.assertEqual(len(structured["defaultSelection"]["ideators"]), expected_workers)
                self.assertEqual(structured["lastSelection"]["level"], "quick")

    def test_present_shortlist_valid_normalization_and_no_disk_persistence(self) -> None:
        omitted_args = make_valid_shortlist_args()
        omitted_args["goal"] = "  Find the cause of a slow database request without adding production load  "
        omitted_args["ideas"][0]["title"] = "  Find its fast twin  "

        explicit_args = make_valid_shortlist_args(
            snapshotId="snap-2",
            parentId="snap-1",
            changedId="replay",
        )

        requests = [
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "present_shortlist", "arguments": omitted_args},
            },
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": "present_shortlist", "arguments": explicit_args},
            },
        ]
        _, responses, data_files = self.run_server(requests)

        # Must not persist any file into data_dir
        self.assertEqual(data_files, [], f"present_shortlist wrote unexpected files: {data_files}")

        # 1. Auto-generated snapshotId & empty optional refs
        res1 = responses[1]["result"]
        self.assertFalse(res1.get("isError", False))
        sc1 = res1["structuredContent"]
        self.assertRegex(sc1["snapshotId"], r"^[A-Za-z0-9_-]{1,32}$")
        self.assertEqual(sc1["goal"], "Find the cause of a slow database request without adding production load")
        self.assertEqual(sc1["favoriteId"], "twin")
        self.assertEqual(sc1["parentId"], "")
        self.assertEqual(sc1["changedId"], "")
        self.assertEqual([idea["id"] for idea in sc1["ideas"]], ["twin", "replay", "change"])
        self.assertEqual(sc1["ideas"][0]["title"], "Find its fast twin")

        content_text = " ".join(c.get("text", "") for c in res1["content"])
        self.assertIn(sc1["snapshotId"], content_text)
        self.assertIn("Find its fast twin", content_text)
        # Concise model content should not dump the full shortlist body back into chat
        self.assertNotIn("Staging data skew", content_text)

        # 2. Explicit snapshotId, parentId, changedId preserved
        res2 = responses[2]["result"]
        self.assertFalse(res2.get("isError", False))
        sc2 = res2["structuredContent"]
        self.assertEqual(sc2["snapshotId"], "snap-2")
        self.assertEqual(sc2["parentId"], "snap-1")
        self.assertEqual(sc2["changedId"], "replay")

    def test_present_shortlist_rejects_malformed_payloads(self) -> None:
        base = make_valid_shortlist_args()
        cases: list[tuple[str, dict[str, Any]]] = []

        # Wrong idea count != 3
        zero_ideas = copy.deepcopy(base)
        zero_ideas["ideas"] = []
        cases.append(("zero_ideas", zero_ideas))

        two_ideas = copy.deepcopy(base)
        two_ideas["ideas"] = two_ideas["ideas"][:2]
        cases.append(("two_ideas", two_ideas))

        four_ideas = copy.deepcopy(base)
        extra = copy.deepcopy(four_ideas["ideas"][2])
        extra["id"] = "fourth"
        four_ideas["ideas"].append(extra)
        cases.append(("four_ideas", four_ideas))

        # Duplicate IDs
        dup_ids = copy.deepcopy(base)
        dup_ids["ideas"][1]["id"] = "twin"
        cases.append(("duplicate_ids", dup_ids))

        # Invalid ID chars / length
        bad_id_space = copy.deepcopy(base)
        bad_id_space["ideas"][1]["id"] = "bad id"
        cases.append(("invalid_id_space", bad_id_space))

        bad_id_slash = copy.deepcopy(base)
        bad_id_slash["ideas"][1]["id"] = "bad/id"
        cases.append(("invalid_id_slash", bad_id_slash))

        bad_id_long = copy.deepcopy(base)
        bad_id_long["ideas"][1]["id"] = "a" * 25
        cases.append(("invalid_id_too_long", bad_id_long))

        # Invalid snapshotId / parentId
        cases.append(("invalid_snapshot_id", make_valid_shortlist_args(snapshotId="bad snap!")))
        cases.append(("invalid_parent_id", make_valid_shortlist_args(parentId="bad/parent")))

        # Invalid favoriteId / changedId
        cases.append(("invalid_favorite_id", make_valid_shortlist_args(favoriteId="missing")))
        cases.append(("empty_favorite_id", make_valid_shortlist_args(favoriteId="")))
        cases.append(("invalid_changed_id", make_valid_shortlist_args(changedId="missing")))

        # Empty required fields
        cases.append(("empty_goal", make_valid_shortlist_args(goal="   ")))
        for field in ("title", "summary", "how", "fit", "tradeoff"):
            bad = copy.deepcopy(base)
            bad["ideas"][0][field] = "   "
            cases.append((f"empty_{field}", bad))

        # Overlong fields
        cases.append(("overlong_goal", make_valid_shortlist_args(goal="g" * 301)))
        limits = {"title": 90, "summary": 240, "how": 450, "fit": 450, "tradeoff": 450}
        for field, limit in limits.items():
            bad = copy.deepcopy(base)
            bad["ideas"][0][field] = "x" * (limit + 1)
            cases.append((f"overlong_{field}", bad))

        # Multi-paragraph embedded blank lines and title newline
        cases.append(("multi_para_goal", make_valid_shortlist_args(goal="Line one.\n\nLine two.")))
        title_nl = copy.deepcopy(base)
        title_nl["ideas"][0]["title"] = "Line one\nLine two"
        cases.append(("newline_title", title_nl))
        for field in ("summary", "how", "fit", "tradeoff"):
            bad = copy.deepcopy(base)
            bad["ideas"][0][field] = "Paragraph one.\n  \nParagraph two."
            cases.append((f"multi_para_{field}", bad))

        requests = [
            {
                "jsonrpc": "2.0",
                "id": idx + 1,
                "method": "tools/call",
                "params": {"name": "present_shortlist", "arguments": args},
            }
            for idx, (_, args) in enumerate(cases)
        ]
        _, responses, data_files = self.run_server(requests)
        self.assertEqual(data_files, [])

        for idx, (label, _) in enumerate(cases):
            with self.subTest(case=label):
                res = responses[idx + 1]["result"]
                self.assertTrue(res.get("isError", False), f"expected isError=True for {label}, got: {res}")

    def test_selector_html_env_override_does_not_affect_shortlist(self) -> None:
        sentinel_html = "<!doctype html><html><body>custom-selector-override</body></html>"
        expected_shortlist_html = (PLUGIN_ROOT / "mcp" / "shortlist.html").read_text(encoding="utf-8")

        with tempfile.TemporaryDirectory(prefix="entropy-swarm-override-") as tmp_dir:
            override_path = Path(tmp_dir) / "custom-selector.html"
            override_path.write_text(sentinel_html, encoding="utf-8")

            requests = [
                {"jsonrpc": "2.0", "id": 1, "method": "resources/read", "params": {"uri": APP_URI}},
                {"jsonrpc": "2.0", "id": 2, "method": "resources/read", "params": {"uri": SHORTLIST_APP_URI}},
            ]
            _, responses, _ = self.run_server(
                requests,
                extra_env={"ENTROPY_SWARM_SELECTOR_HTML": str(override_path)},
            )

        self.assertEqual(responses[1]["result"]["contents"][0]["text"], sentinel_html)
        self.assertEqual(responses[2]["result"]["contents"][0]["text"], expected_shortlist_html)

    def test_save_selection_round_trip_explicit_flags_and_filtering(self) -> None:
        with tempfile.TemporaryDirectory(prefix="entropy-swarm-persist-") as shared_dir:
            # 1. Process A saves a selection
            _, save_res, files_after_save = self.run_server(
                [
                    {
                        "jsonrpc": "2.0",
                        "id": 1,
                        "method": "tools/call",
                        "params": {
                            "name": "save_selection",
                            "arguments": {
                                "ideators": ["gemini-test-1-medium", "claude-test-1-high", "gpt-test-1-high"],
                                "escalator": "claude-test-1-high",
                                "level": "max",
                            },
                        },
                    },
                    {
                        "jsonrpc": "2.0",
                        "id": 2,
                        "method": "tools/call",
                        "params": {
                            "name": "save_selection",
                            "arguments": {"ideators": [], "escalator": "", "level": "quick"},
                        },
                    },
                ],
                data_dir=shared_dir,
            )
            self.assertEqual(save_res[1]["result"]["structuredContent"], {"saved": True, "count": 3})
            self.assertFalse(save_res[2]["result"]["structuredContent"]["saved"])
            self.assertEqual(files_after_save, ["last_selection.json"])

            # 2. Process B reloads across restart and checks explicit flags + partial/full filtering
            reduced_models = copy.deepcopy(SYNTHETIC_MODELS)
            reduced_models["quotas"]["gpt-test-1-high"] = {"quota_remaining": "0%"}
            reduced_models["quotas"]["claude-test-1-high"] = {"quota_remaining": "0%"}

            all_gone_models = {
                "models": ["gemini-test-1-high"],
                "display_names": {"gemini-test-1-high": "Gemini Test 1 (High)"},
                "quotas": {"gemini-test-1-high": {"quota_remaining": "90%"}},
            }

            _, open_res, _ = self.run_server(
                [
                    {
                        "jsonrpc": "2.0",
                        "id": 1,
                        "method": "tools/call",
                        "params": {
                            "name": "open_model_selector",
                            "arguments": {"topic": "Omitted args", "models_json": json.dumps(SYNTHETIC_MODELS)},
                        },
                    },
                    {
                        "jsonrpc": "2.0",
                        "id": 2,
                        "method": "tools/call",
                        "params": {
                            "name": "open_model_selector",
                            "arguments": {
                                "topic": "Explicit args",
                                "models_json": json.dumps(SYNTHETIC_MODELS),
                                "level": "balanced",
                                "workers": 3,
                                "effort": "medium",
                            },
                        },
                    },
                    {
                        "jsonrpc": "2.0",
                        "id": 3,
                        "method": "tools/call",
                        "params": {
                            "name": "open_model_selector",
                            "arguments": {"topic": "Partial exhaust", "models_json": json.dumps(reduced_models)},
                        },
                    },
                    {
                        "jsonrpc": "2.0",
                        "id": 4,
                        "method": "tools/call",
                        "params": {
                            "name": "open_model_selector",
                            "arguments": {"topic": "All gone", "models_json": json.dumps(all_gone_models)},
                        },
                    },
                ],
                data_dir=shared_dir,
            )

        sc_omitted = open_res[1]["result"]["structuredContent"]
        self.assertFalse(sc_omitted["explicitLevel"])
        self.assertFalse(sc_omitted["workersProvided"])
        self.assertFalse(sc_omitted["explicitWorkers"])
        self.assertFalse(sc_omitted["explicitEffort"])
        self.assertEqual(
            sc_omitted["lastSelection"],
            {
                "ideators": ["gemini-test-1-medium", "claude-test-1-high", "gpt-test-1-high"],
                "escalator": "claude-test-1-high",
                "escalatorDropped": False,
                "level": "max",
                "droppedCount": 0,
            },
        )

        sc_explicit = open_res[2]["result"]["structuredContent"]
        self.assertEqual(sc_explicit["level"], "quick")
        self.assertTrue(sc_explicit["explicitLevel"])
        self.assertTrue(sc_explicit["workersProvided"])
        self.assertFalse(sc_explicit["explicitWorkers"])
        self.assertTrue(sc_explicit["explicitEffort"])

        sc_partial = open_res[3]["result"]["structuredContent"]
        self.assertEqual(
            sc_partial["lastSelection"],
            {
                "ideators": ["gemini-test-1-medium"],
                "escalator": "",
                "escalatorDropped": True,
                "level": "max",
                "droppedCount": 2,
            },
        )

        sc_gone = open_res[4]["result"]["structuredContent"]
        self.assertIsNone(sc_gone["lastSelection"])

        # 3. Unexpanded literal ${PLUGIN_DATA} is ignored without creating a bogus directory
        with tempfile.TemporaryDirectory(prefix="entropy-swarm-cwd-") as cwd_dir:
            proc = subprocess.run(
                [sys.executable, str(PLUGIN_ROOT / "mcp" / "server.py"), "--data-dir", "${PLUGIN_DATA}"],
                input=json.dumps({
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {
                        "name": "save_selection",
                        "arguments": {"ideators": ["gemini-test-1-high"], "level": "quick"},
                    },
                }) + "\n",
                cwd=cwd_dir,
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertFalse((Path(cwd_dir) / "${PLUGIN_DATA}").exists())
            reply = json.loads(proc.stdout.strip())
            self.assertFalse(reply["result"]["structuredContent"]["saved"])
            self.assertIn("ignoring unexpanded ${PLUGIN_DATA}", proc.stderr)


if __name__ == "__main__":
    unittest.main()
