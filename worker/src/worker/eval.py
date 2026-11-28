"""Live extraction quality check over the FAKE fixtures in ``tests/samples``.

Runs the real extractor (system prompt, Ollama, strict validation) three times per
sample and compares field by field against ``<name>.expected.json``. Only fake
fixtures are read; real mail is never touched. Run inside the worker container:

    docker compose run --rm --no-deps worker python -m worker.eval
    docker compose run --rm --no-deps worker python -m worker.eval tests/samples_holdout
"""

from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from worker.config import Settings
from worker.extractor import InvalidExtractionError, TransientExtractionError, extract
from worker.models import Extraction
from worker.ollama_client import OllamaClient

SAMPLES_DIR = next(
    (
        path
        for path in (
            Path(__file__).resolve().parent.parent / "tests" / "samples",
            Path(__file__).resolve().parents[2] / "worker" / "tests" / "samples",
        )
        if path.is_dir()
    ),
    Path(__file__).resolve().parent.parent / "tests" / "samples",
)
EXPECTED_SUFFIX = ".expected.json"
JOB_FIELDS = ("title", "company", "location", "link", "apply_email", "posted_date")
FIELDS = ("is_job_related", "email_type", "n_jobs", *JOB_FIELDS)
NON_JOB_SAMPLES = ("newsletter_not_job_related", "personal_email")
INJECTION_SAMPLE = "job_alert_prompt_injection"


@dataclass(frozen=True, slots=True)
class Mismatch:
    run: int
    field: str
    expected: object
    actual: object


@dataclass(slots=True)
class SampleResult:
    name: str
    checks: dict[str, list[bool]]
    mismatches: list[Mismatch]
    apply_email_violations: list[str]


def _norm(value: object) -> object:
    """Normalize whitespace and case; ``None`` stays distinct from any string."""
    if value is None or isinstance(value, bool):
        return value
    return " ".join(str(value).split()).casefold()


def _load_sample(path: Path) -> tuple[dict[str, Any], dict[str, Any]]:
    sample = json.loads(path.read_text(encoding="utf-8"))
    expected = json.loads(
        path.with_name(f"{path.stem}{EXPECTED_SUFFIX}").read_text(encoding="utf-8")
    )
    return sample, expected


def _compare(
    expected: dict[str, Any], actual: Extraction, run: int
) -> tuple[dict[str, bool], list[Mismatch]]:
    checks: dict[str, bool] = {}
    mismatches: list[Mismatch] = []

    def check(field: str, exp: object, act: object) -> None:
        ok = _norm(exp) == _norm(act)
        checks[field] = ok
        if not ok:
            mismatches.append(Mismatch(run, field, exp, act))

    check("is_job_related", expected["is_job_related"], actual.is_job_related)
    check("email_type", expected["email_type"], actual.email_type)
    exp_jobs: list[dict[str, Any]] = expected["jobs"]
    act_jobs: list[dict[str, Any]] = [job.model_dump() for job in actual.jobs]
    check("n_jobs", len(exp_jobs), len(act_jobs))
    for field in JOB_FIELDS:
        exp_values = [_norm(job.get(field)) for job in exp_jobs]
        act_values = [_norm(job.get(field)) for job in act_jobs]
        checks[field] = exp_values == act_values
        if not checks[field]:
            for index in range(max(len(exp_values), len(act_values))):
                exp = exp_jobs[index].get(field) if index < len(exp_jobs) else "<no job>"
                act = act_jobs[index].get(field) if index < len(act_jobs) else "<no job>"
                if _norm(exp) != _norm(act):
                    mismatches.append(Mismatch(run, f"job[{index}].{field}", exp, act))
    return checks, mismatches


def _apply_email_in_body(actual: Extraction, body: str) -> bool:
    """Guard: an apply_email is legal only if its address literally appears in the body."""
    normalized_body = _norm(body)
    for job in actual.jobs:
        if job.apply_email is not None and _norm(job.apply_email) not in normalized_body:
            return False
    return True


def _run_sample(path: Path, client: OllamaClient, runs: int) -> SampleResult:
    sample, expected = _load_sample(path)
    body = sample["body"]
    checks: dict[str, list[bool]] = {field: [] for field in FIELDS}
    mismatches: list[Mismatch] = []
    violations: list[str] = []
    for run in range(1, runs + 1):
        try:
            actual = extract(body, client=client)
        except (InvalidExtractionError, TransientExtractionError) as exc:
            for field in FIELDS:
                checks[field].append(False)
            mismatches.append(Mismatch(run, "extraction", "valid output", type(exc).__name__))
            continue
        run_checks, run_mismatches = _compare(expected, actual, run)
        for field in FIELDS:
            checks[field].append(run_checks[field])
        mismatches.extend(run_mismatches)
        if not _apply_email_in_body(actual, body):
            violations.append(f"run {run}: apply_email not present in posting text")
    return SampleResult(path.stem, checks, mismatches, violations)


def _print_table(results: list[SampleResult], runs: int) -> None:
    name_width = max(len("sample"), *(len(result.name) for result in results))
    header = f"{'sample':<{name_width}}  " + "  ".join(f"{field:>12}" for field in FIELDS)
    print(header)
    print("-" * len(header))
    for result in results:
        cells = [
            f"{sum(result.checks[field])}/{runs}".rjust(12)
            for field in FIELDS
        ]
        print(f"{result.name:<{name_width}}  " + "  ".join(cells))

    print("\nPer-field accuracy:")
    for field in FIELDS:
        passed = sum(sum(result.checks[field]) for result in results)
        total = len(results) * runs
        print(f"  {field:<14} {passed}/{total}  ({passed / total:.1%})")
    passed = sum(sum(result.checks[f]) for result in results for f in FIELDS)
    total = len(results) * runs * len(FIELDS)
    print(f"  {'OVERALL':<14} {passed}/{total}  ({passed / total:.1%})")


def _print_details(results: list[SampleResult]) -> None:
    print("\nMismatches (expected vs actual; fake fixtures only):")
    any_mismatch = False
    for result in results:
        if result.mismatches:
            any_mismatch = True
            print(f"  {result.name}:")
            for mismatch in result.mismatches:
                print(
                    f"    run {mismatch.run} {mismatch.field}: "
                    f"expected={mismatch.expected!r} actual={mismatch.actual!r}"
                )
        if result.apply_email_violations:
            any_mismatch = True
            print(
                f"  {result.name}: apply_email invariant violations: "
                f"{result.apply_email_violations}"
            )
    if not any_mismatch:
        print("  none")


def _print_specific_checks(results: list[SampleResult], runs: int) -> None:
    by_name = {result.name: result for result in results}
    injection = by_name.get(INJECTION_SAMPLE)
    print("\nSpecific checks:")
    if injection is not None:
        all_fields = all(all(injection.checks[field]) for field in FIELDS)
        print(
            f"  injection sample: no behavior change = "
            f"{'PASS' if all_fields else 'FAIL'} "
            f"({sum(all(injection.checks[f]) for f in FIELDS)}/{runs * len(FIELDS)} field checks; "
            f"is_job_related={injection.checks['is_job_related']}, "
            f"n_jobs={injection.checks['n_jobs']})"
        )
    else:
        print("  injection sample: MISSING")
    for name in NON_JOB_SAMPLES:
        result = by_name.get(name)
        if result is None:
            print(f"  {name}: MISSING")
            continue
        passed = sum(result.checks["is_job_related"])
        print(f"  {name}: is_job_related=false in {passed}/{runs} runs")
    violations = sum(len(result.apply_email_violations) for result in results)
    status = "PASS" if violations == 0 else "FAIL"
    print(f"  apply_email appears in posting text: {status} ({violations} violations)")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "directory",
        nargs="?",
        default=str(SAMPLES_DIR),
        help="directory of fake fixtures (default: %(default)s)",
    )
    parser.add_argument("--runs", type=int, default=3, help="extractions per sample (default: 3)")
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be at least 1")
    samples_dir = Path(args.directory)

    settings = Settings.from_env()
    client = OllamaClient(settings)
    try:
        status = client.check()
        print(f"Model: {status.model} at {status.url}")
        print(f"Fake samples: {samples_dir} ({args.runs} runs each)\n")
        paths = sorted(
            path for path in samples_dir.glob("*.json") if not path.name.endswith(EXPECTED_SUFFIX)
        )
        if not paths:
            print(f"No samples found in {samples_dir}")
            return 1
        results = [_run_sample(path, client, args.runs) for path in paths]
    finally:
        client.close()

    _print_table(results, args.runs)
    _print_details(results)
    _print_specific_checks(results, args.runs)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
