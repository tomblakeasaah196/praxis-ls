"use strict";

/**
 * The migrator runs migration files one statement at a time so the live copy
 * can replay each schema change at its exact place (doc/STANDBY.md). The split
 * must therefore be exactly psql's: a statement cut in the wrong place would
 * fail a deploy, and a statement merged with the next would replay too early.
 */

const fs = require("fs");
const path = require("path");
const { split, segments, isBlank, UnsplittableSql } = require("../../src/services/platform/standby/sql-split");
const m = require("../../src/services/platform/migrator");

describe("sql-split: every migration in the repository", () => {
  const dirs = ["platform", "tenant", "seeds"].map((d) => path.join(m.MIGRATIONS, d));
  const files = dirs.flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith(".sql")).map((f) => path.join(d, f)));

  test("there are migrations to check", () => {
    expect(files.length).toBeGreaterThan(300);
  });

  test("splitting loses nothing: the segments join back to the file byte for byte", () => {
    const lossy = files.filter((f) => {
      const text = fs.readFileSync(f, "utf8");
      return segments(text).join("") !== text;
    });
    expect(lossy).toEqual([]);
  });

  test("no file is refused, and none yields an empty statement", () => {
    const problems = [];
    for (const f of files) {
      try {
        for (const s of split(fs.readFileSync(f, "utf8"))) if (!s.trim()) problems.push(`${path.basename(f)}: empty`);
      } catch (err) {
        problems.push(`${path.basename(f)}: ${err.message}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("sql-split: the lexer", () => {
  test("plain statements, with the trailing one unterminated", () => {
    expect(split("CREATE TABLE a (id int);\nINSERT INTO a VALUES (1);\nSELECT 1")).toEqual([
      "CREATE TABLE a (id int)",
      "\nINSERT INTO a VALUES (1)",
      "\nSELECT 1",
    ]);
  });

  test("semicolons inside strings, identifiers, comments and dollar bodies do not split", () => {
    const sql = [
      "INSERT INTO t VALUES ('a;b', 'it''s; fine');",
      'CREATE TABLE "odd;name" (x int);',
      "-- a comment; with a semicolon\nSELECT 2;",
      "/* block; /* nested; */ still comment; */ SELECT 3;",
      "DO $$ BEGIN PERFORM 1; PERFORM 2; END $$;",
      "CREATE FUNCTION f() RETURNS int LANGUAGE sql AS $body$ SELECT 1; $body$;",
      "SELECT E'back\\'slash; quote';",
    ].join("\n");
    const out = split(sql);
    expect(out).toHaveLength(7);
    expect(out[4]).toContain("PERFORM 2; END $$");
    expect(out[5]).toContain("SELECT 1; $body$");
    expect(out[6]).toContain("E'back\\'slash; quote'");
  });

  test("a $ inside an identifier, or a parameter like $1, is not a dollar quote", () => {
    expect(split("SELECT a$b$c FROM t; SELECT $1;")).toEqual(["SELECT a$b$c FROM t", " SELECT $1"]);
  });

  test("a semicolon inside parentheses does not end the statement", () => {
    expect(split("SELECT (1;2); SELECT 3")).toEqual(["SELECT (1;2)", " SELECT 3"]);
  });

  test("standard strings keep backslashes ordinary", () => {
    expect(split("SELECT 'C:\\path\\'; SELECT 2")).toEqual(["SELECT 'C:\\path\\'", " SELECT 2"]);
  });

  test("comment-only and blank segments are dropped", () => {
    expect(split("SELECT 1;\n-- trailing note\n;  \n/* end */")).toEqual(["SELECT 1"]);
    expect(isBlank("  -- x\n /* y /* z */ */ \n")).toBe(true);
    expect(isBlank(" -- x\n SELECT 1")).toBe(false);
  });

  test("BEGIN ATOMIC and unterminated text are refused, never guessed", () => {
    expect(() => split("CREATE FUNCTION f() RETURNS int BEGIN ATOMIC SELECT 1; END;")).toThrow(UnsplittableSql);
    expect(() => split("SELECT 'open")).toThrow(UnsplittableSql);
    expect(() => split("SELECT $x$ open")).toThrow(UnsplittableSql);
    expect(() => split("SELECT 1 /* open")).toThrow(UnsplittableSql);
  });
});

describe("migrator.runFileSql", () => {
  function client(failAt = null) {
    const sent = [];
    return {
      sent,
      async query(text) {
        sent.push(text);
        if (failAt !== null && sent.length === failAt) throw new Error("boom");
        return { rows: [] };
      },
    };
  }

  test("sets the search path, then sends each statement on its own", async () => {
    const cli = client();
    await m.runFileSql(cli, "CREATE TABLE a (id int);\nALTER TABLE a ADD COLUMN b int;", "live,public");
    expect(cli.sent).toEqual(["SET search_path = live,public", "CREATE TABLE a (id int)", "\nALTER TABLE a ADD COLUMN b int"]);
  });

  test("names the statement that failed", async () => {
    const cli = client(3);
    await expect(m.runFileSql(cli, "SELECT 1;\n-- why\nALTER TABLE x ADD COLUMN y int;", "live")).rejects.toThrow(
      /boom \(statement 2 of 2: ALTER TABLE x ADD COLUMN y int\)/,
    );
  });

  test("a file the splitter refuses is sent whole, as before", async () => {
    const cli = client();
    const sql = "CREATE FUNCTION f() RETURNS int BEGIN ATOMIC SELECT 1; END;";
    await m.runFileSql(cli, sql, null);
    expect(cli.sent).toEqual([sql]);
  });
});
