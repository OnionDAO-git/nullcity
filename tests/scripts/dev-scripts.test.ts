import { describe, expect, test } from "bun:test";

function runScript(script: string, args: string[] = [], env: Record<string, string> = {}) {
  return Bun.spawnSync({
    cmd: ["bash", script, ...args],
    cwd: process.cwd(),
    env: {
      ...process.env,
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
}

function outputOf(result: ReturnType<typeof runScript>): string {
  return `${result.stdout.toString()}\n${result.stderr.toString()}`;
}

describe("dev demo scripts", () => {
  test("dev-demo-world documents the canonical demo residents and Chicago places", () => {
    const result = runScript("scripts/dev-demo-world.sh", ["--help"]);
    const output = outputOf(result);

    expect(result.exitCode).toBe(0);
    expect(output).toContain("James");
    expect(output).toContain("Dev");
    expect(output).toContain("Elias");
    expect(output).toContain("Union Station");
    expect(output).toContain("Riverwalk");
    expect(output).toContain("Pedway");
  });

  test("dev-demo-world dry-run previews its mutations without touching services", () => {
    const result = runScript("scripts/dev-demo-world.sh", ["--dry-run"], {
      API_URL: "http://example.invalid:3001",
      PORTAL_URL: "http://example.invalid:3002",
    });
    const output = outputOf(result);

    expect(result.exitCode).toBe(0);
    expect(output).toContain("DRY RUN");
    expect(output).toContain("would ensure resident James");
    expect(output).toContain("would ensure resident Dev");
    expect(output).toContain("would ensure resident Elias");
    expect(output).toContain("would ensure place Union Station");
    expect(output).toContain("would reload City API geography graph");
  });

  test("dev-demo-world dry-run shows when Spark runtime pods will be rebuilt", () => {
    const result = runScript("scripts/dev-demo-world.sh", ["--dry-run"], {
      SPARK_REBUILD: "1",
    });
    const output = outputOf(result);

    expect(result.exitCode).toBe(0);
    expect(output).toContain("would rebuild Spark runtime pods");
  });

  test("dev-status has a help mode that does not require Kubernetes", () => {
    const result = runScript("scripts/dev-status.sh", ["--help"]);
    const output = outputOf(result);

    expect(result.exitCode).toBe(0);
    expect(output).toContain("Null City");
    expect(output).toContain("Dev Status");
    expect(output).toContain("services");
    expect(output).toContain("residents");
    expect(output).toContain("places");
    expect(output).toContain("LOCAL_INFERENCE_ENABLE_THINKING");
  });

  test("dev-reset-db has a help mode that explains reset vs teardown", () => {
    const result = runScript("scripts/dev-reset-db.sh", ["--help"]);
    const output = outputOf(result);

    expect(result.exitCode).toBe(0);
    expect(output).toContain("Dev DB Reset");
    expect(output).toContain("reset");
    expect(output).toContain("teardown");
    expect(output).toContain("postgres-data-postgres-0");
  });

  test("dev-reset-db dry-run previews destructive database reset", () => {
    const result = runScript("scripts/dev-reset-db.sh", ["--dry-run"]);
    const output = outputOf(result);

    expect(result.exitCode).toBe(0);
    expect(output).toContain("DRY RUN");
    expect(output).toContain("would delete Postgres PVC");
    expect(output).toContain("postgres-data-postgres-0");
    expect(output).toContain("would not delete repo files");
  });
});
