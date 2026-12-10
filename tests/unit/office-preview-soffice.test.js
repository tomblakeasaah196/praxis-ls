"use strict";
/**
 * The LibreOffice runner behind the Library's Office preview (DOC-05), with
 * the process itself replaced: no test machine has LibreOffice, and what is
 * worth pinning here is everything AROUND the process. Its own profile per
 * run, a temp directory that is always removed, a timeout that kills the
 * whole group, a non-zero exit and a missing binary named as such, and a
 * queue that never runs two at once and refuses past its length.
 *
 * The real conversion is exercised inside the built image by CI
 * (scripts/ci/office-preview-probe.js).
 */
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");
const childProcess = require("child_process");
const soffice = require("../../src/services/office-preview/soffice");

const PDF = Buffer.from("%PDF-1.7\n%probe\n");

/** A child process that does what `behave(args, child)` says. */
function fakeSpawn(behave) {
  return jest.spyOn(childProcess, "spawn").mockImplementation((bin, args) => {
    const child = new EventEmitter();
    child.pid = 4242;
    child.stderr = new EventEmitter();
    child.kill = jest.fn();
    child.args = args;
    if (bin !== "taskkill") setImmediate(() => behave(args, child));
    return child;
  });
}

const argAfter = (args, flag) => args[args.indexOf(flag) + 1];
const inputOf = (args) => args[args.length - 1];
/** Wait for a condition rather than a fixed time: a loaded CI runner is slow to write temp files. */
async function until(cond, ms = 5000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}
const writePdf = (args) => fs.writeFileSync(path.join(argAfter(args, "--outdir"), "source.pdf"), PDF);

afterEach(() => {
  jest.restoreAllMocks();
  soffice._reset();
});

describe("soffice runner", () => {
  it("converts in a fresh directory with its own profile, then removes the directory", async () => {
    let seen;
    fakeSpawn((args, child) => {
      seen = args;
      // The profile is seeded before the start: macros off, remote links blocked.
      const profile = new URL(args.find((a) => a.startsWith("-env:UserInstallation=")).split("=")[1]);
      const xcu = fs.readFileSync(path.join(require("url").fileURLToPath(profile), "user", "registrymodifications.xcu"), "utf8");
      expect(xcu).toContain("BlockUntrustedRefererLinks");
      expect(xcu).toContain("DisableMacrosExecution");
      expect(fs.readFileSync(inputOf(args), "utf8")).toBe("word bytes");
      writePdf(args);
      child.emit("close", 0, null);
    });
    const pdf = await soffice.convertToPdf(Buffer.from("word bytes"), "docx", { binary: "/fake/soffice" });
    expect(pdf.equals(PDF)).toBe(true);
    expect(seen).toEqual(expect.arrayContaining(["--headless", "--convert-to", "pdf"]));
    expect(path.basename(inputOf(seen))).toBe("source.docx");
    expect(seen.some((a) => /^-env:UserInstallation=file:\/\//.test(a))).toBe(true);
    expect(fs.existsSync(path.dirname(inputOf(seen)))).toBe(false);
    expect(soffice._state()).toEqual({ active: 0, waiting: 0 });
  });

  it("gives two runs two different profiles", async () => {
    const profiles = [];
    fakeSpawn((args, child) => {
      profiles.push(args.find((a) => a.startsWith("-env:UserInstallation=")));
      writePdf(args);
      child.emit("close", 0, null);
    });
    await Promise.all([
      soffice.convertToPdf(Buffer.from("a"), "xlsx", { binary: "/fake/soffice" }),
      soffice.convertToPdf(Buffer.from("b"), "pptx", { binary: "/fake/soffice" }),
    ]);
    expect(new Set(profiles).size).toBe(2);
  });

  it("reads a French CSV with its own separator", async () => {
    let seen;
    fakeSpawn((args, child) => {
      seen = args;
      writePdf(args);
      child.emit("close", 0, null);
    });
    await soffice.convertToPdf(Buffer.from("a;b\n1;2\n"), "csv", { binary: "/fake/soffice", csvSeparator: ";" });
    expect(seen).toContain("--infilter=CSV:59,34,76,1");
  });

  it("says SOFFICE_MISSING when there is no LibreOffice on the machine", async () => {
    const spawn = fakeSpawn(() => {});
    await expect(soffice.convertToPdf(Buffer.from("x"), "docx", { binary: null })).rejects.toMatchObject({ code: "SOFFICE_MISSING" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("says SOFFICE_MISSING when the binary vanished between the lookup and the spawn", async () => {
    let dir;
    fakeSpawn((args, child) => {
      dir = path.dirname(inputOf(args));
      child.emit("error", Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }));
    });
    await expect(soffice.convertToPdf(Buffer.from("x"), "docx", { binary: "/gone/soffice" })).rejects.toMatchObject({ code: "SOFFICE_MISSING" });
    expect(fs.existsSync(dir)).toBe(false);
  });

  it("says SOFFICE_FAILED on a non-zero exit, and still cleans up", async () => {
    let dir;
    fakeSpawn((args, child) => {
      dir = path.dirname(inputOf(args));
      child.stderr.emit("data", "Error: source file could not be loaded");
      child.emit("close", 81, null);
    });
    const err = await soffice.convertToPdf(Buffer.from("x"), "doc", { binary: "/fake/soffice" }).catch((e) => e);
    expect(err).toBeInstanceOf(soffice.SofficeError);
    expect(err.code).toBe("SOFFICE_FAILED");
    expect(err.message).toContain("could not be loaded");
    expect(fs.existsSync(dir)).toBe(false);
  });

  it("says SOFFICE_FAILED when it exits 0 but wrote no PDF", async () => {
    fakeSpawn((_args, child) => child.emit("close", 0, null));
    await expect(soffice.convertToPdf(Buffer.from("x"), "ppt", { binary: "/fake/soffice" })).rejects.toMatchObject({ code: "SOFFICE_FAILED" });
  });

  it("kills the whole process group on timeout and frees the slot", async () => {
    let dir;
    fakeSpawn((args) => {
      dir = path.dirname(inputOf(args));
      /* never closes */
    });
    const kill = jest.spyOn(process, "kill").mockImplementation(() => true);
    const err = await soffice.convertToPdf(Buffer.from("x"), "xls", { binary: "/fake/soffice", timeoutMs: 30 }).catch((e) => e);
    expect(err.code).toBe("SOFFICE_TIMEOUT");
    if (process.platform === "win32") {
      expect(childProcess.spawn).toHaveBeenCalledWith("taskkill", ["/pid", "4242", "/T", "/F"], expect.anything());
    } else {
      expect(kill).toHaveBeenCalledWith(-4242, "SIGKILL");
    }
    expect(fs.existsSync(dir)).toBe(false);
    expect(soffice._state()).toEqual({ active: 0, waiting: 0 });
  });

  it("runs one conversion at a time and queues the next", async () => {
    const children = [];
    fakeSpawn((args, child) => children.push({ args, child }));
    const first = soffice.convertToPdf(Buffer.from("1"), "docx", { binary: "/fake/soffice" });
    const second = soffice.convertToPdf(Buffer.from("2"), "docx", { binary: "/fake/soffice" });
    await until(() => children.length === soffice.MAX_CONCURRENT && soffice._state().waiting === 1);
    await new Promise((r) => setTimeout(r, 30));
    expect(children).toHaveLength(soffice.MAX_CONCURRENT);
    writePdf(children[0].args);
    children[0].child.emit("close", 0, null);
    await first;
    await until(() => children.length === 2);
    writePdf(children[1].args);
    children[1].child.emit("close", 0, null);
    await second;
    expect(soffice._state()).toEqual({ active: 0, waiting: 0 });
  });

  it("refuses at once with SOFFICE_BUSY when the queue is full", async () => {
    const children = [];
    fakeSpawn((args, child) => children.push({ args, child }));
    const running = [];
    for (let i = 0; i < soffice.MAX_CONCURRENT + soffice.MAX_QUEUED; i += 1) {
      running.push(soffice.convertToPdf(Buffer.from(String(i)), "csv", { binary: "/fake/soffice" }));
    }
    await expect(soffice.convertToPdf(Buffer.from("late"), "csv", { binary: "/fake/soffice" })).rejects.toMatchObject({ code: "SOFFICE_BUSY" });
    // Let them all finish, one by one.
    for (let i = 0; i < running.length; i += 1) {
      await until(() => children.length > i);
      const { args, child } = children[i];
      writePdf(args);
      child.emit("close", 0, null);
      await running[i];
    }
    expect(soffice._state()).toEqual({ active: 0, waiting: 0 });
  });

  it("refuses an extension it does not convert, before anything runs", async () => {
    const spawn = fakeSpawn(() => {});
    await expect(soffice.convertToPdf(Buffer.from("x"), "exe", { binary: "/fake/soffice" })).rejects.toMatchObject({ code: "SOFFICE_FAILED" });
    expect(spawn).not.toHaveBeenCalled();
  });
});
