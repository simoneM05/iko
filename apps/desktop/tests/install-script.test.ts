import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// scripts/install.sh with a made-up release and a PATH that holds only the
// commands listed here: no real package manager and no real sudo can be reached.
const SCRIPT = fileURLToPath(new URL("../../../scripts/install.sh", import.meta.url));
const VERSION = "9.8.7";
const FILES = {
  deb: `Kitsubi_${VERSION}_amd64.deb`,
  rpm: `Kitsubi-${VERSION}-1.x86_64.rpm`,
  pacman: `kitsubi-${VERSION}-1-x86_64.pkg.tar.zst`,
  appimage: `Kitsubi_${VERSION}_amd64.AppImage`,
};
const TOOLS = [
  "sh", "env", "curl", "awk", "sed", "grep", "mktemp", "chmod", "mkdir", "mv", "cp", "rm", "ln", "cat", "dirname", "readlink", "sha256sum", "true",
];
const FAKE_APPIMAGE = `#!/bin/sh
[ "$1" = --appimage-version ] && exit 0
[ "$1" = --appimage-extract ] || exit 1
mkdir -p "squashfs-root/$(dirname "$2")"
echo picture > "squashfs-root/$2"
`;

type System = {
  /** Stub commands: name → body of a shell script. Every call is logged. */
  commands?: Record<string, string>;
  /** Files of the made-up system root. */
  root?: string[];
  home?: string;
  publish?: Partial<typeof FILES>;
};

function makeSystem({ commands = {}, root = [], home = "home", publish = FILES }: System) {
  const base = mkdtempSync(path.join(tmpdir(), "kitsubi-install-"));
  const dir = (name: string) => {
    const full = path.join(base, name);
    mkdirSync(full, { recursive: true });
    return full;
  };
  const bin = dir("bin");
  for (const tool of TOOLS) {
    const real = ["/usr/bin", "/bin"].map((d) => path.join(d, tool)).find((file) => existsSync(file));
    assert.ok(real, `${tool} is needed by this test`);
    symlinkSync(real, path.join(bin, tool));
  }
  const log = path.join(base, "calls.log");
  writeFileSync(log, "");
  const stubs: Record<string, string> = {
    uname: 'case "$1" in -m) echo x86_64 ;; *) echo Linux ;; esac',
    id: "echo 1000",
    getconf: "echo glibc 2.40",
    sudo: 'exec "$@"',
    ...commands,
  };
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(path.join(bin, name), 0o755);
  }
  const systemRoot = dir("root");
  for (const file of root) {
    mkdirSync(path.dirname(path.join(systemRoot, file)), { recursive: true });
    writeFileSync(path.join(systemRoot, file), "x\n");
  }
  const site = dir("site");
  const packages = path.join(site, `download/v${VERSION}`);
  const latest = path.join(site, "latest/download");
  mkdirSync(packages, { recursive: true });
  mkdirSync(latest, { recursive: true });
  let sums = "";
  for (const [kind, name] of Object.entries(publish)) {
    const content = kind === "appimage" ? FAKE_APPIMAGE : `a ${kind} package\n`;
    writeFileSync(path.join(packages, name), content);
    sums += `${createHash("sha256").update(content).digest("hex")}  ${name}\n`;
  }
  writeFileSync(path.join(latest, "SHA256SUMS"), sums);
  const homeDir = dir(home);
  const env = {
    HOME: homeDir, PATH: bin, TMPDIR: dir("tmp"), KITSUBI_RELEASES_URL: `file://${site}`, KITSUBI_SYSTEM_ROOT: systemRoot,
  };
  return {
    home: homeDir,
    packages,
    tmp: env.TMPDIR,
    appimage: path.join(homeDir, ".local/share/kitsubi/Kitsubi.AppImage"),
    menu: path.join(homeDir, ".local/share/applications/kitsubi.desktop"),
    command: path.join(homeDir, ".local/bin/kitsubi"),
    calls: () => readFileSync(log, "utf8"),
    // Its own session, so it has no terminal to ask at.
    run: (args: string[] = [], script = readFileSync(SCRIPT, "utf8")) =>
      new Promise<{ code: number | null; output: string }>((resolve, reject) => {
        const child = spawn(path.join(bin, "sh"), ["-s", "--", ...args], { env, detached: true });
        let output = "";
        child.stdout.on("data", (chunk) => (output += chunk));
        child.stderr.on("data", (chunk) => (output += chunk));
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, output }));
        child.stdin.on("error", () => {});
        child.stdin.end(script);
      }),
    remove: () => rmSync(base, { recursive: true, force: true }),
  };
}

function scenario(name: string, system: System, body: (s: ReturnType<typeof makeSystem>) => Promise<void>) {
  test(name, async () => {
    const s = makeSystem(system);
    try {
      await body(s);
      assert.deepEqual(readdirSync(s.tmp), [], "nothing is left in the temporary folder");
    } finally {
      s.remove();
    }
  });
}

const ARCH: System = {
  root: ["var/lib/pacman/local/ALPM_DB_VERSION"],
  commands: {
    pacman: `case "$1 $2" in -Si*) echo "Version         : 2.52.1-1" ;; -U*) echo "kitsubi ${VERSION}-1" > "$HOME/.db" ;; "-Q kitsubi") cat "$HOME/.db" 2> /dev/null ;; *) exit 1 ;; esac`,
  },
};
const DEBIAN: System = {
  root: ["var/lib/dpkg/status"],
  commands: {
    "apt-get": `[ "$1" != install ] || echo "installed ${VERSION}" > "$HOME/.db"`,
    "apt-cache": 'echo "  Candidate: 2.50.4-0ubuntu0.22.04.1"',
    "dpkg-query": 'cat "$HOME/.db" 2> /dev/null',
  },
};

scenario("an unknown system gets the AppImage, in the menu, without the administrator", { root: ["dev/fuse"], commands: { fusermount3: "" } }, async (s) => {
  const first = await s.run();
  assert.equal(first.code, 0, first.output);
  assert.ok(statSync(s.appimage).mode & 0o100, "it can be run");
  assert.match(readFileSync(s.menu, "utf8"), new RegExp(`^Exec="${s.appimage}"$`, "m"));
  assert.equal(readFileSync(path.join(s.home, ".local/share/icons/hicolor/512x512/apps/kitsubi-appimage.png"), "utf8"), "picture\n");
  assert.ok(lstatSync(s.command).isSymbolicLink());
  assert.doesNotMatch(s.calls(), /sudo/);
  const second = await s.run();
  assert.equal(second.code, 0, second.output);
  assert.match(second.output, /already here/);
  assert.doesNotMatch(second.output, /Downloading/);
});

scenario("without FUSE the AppImage unpacks itself at each start", { home: "a home $x" }, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  assert.match(output, /FUSE is missing/);
  // Quoted twice, as the desktop entry specification asks.
  const menu = readFileSync(s.menu, "utf8");
  assert.ok(menu.includes(`Exec=env APPIMAGE_EXTRACT_AND_RUN=1 "${s.appimage.replace("$", "\\\\$")}"\n`), menu);
  assert.match(readFileSync(s.command, "utf8"), /^APPIMAGE_EXTRACT_AND_RUN=1 exec '.*' "\$@"$/m);
  execFileSync("sh", ["-n", s.command]);
});

scenario("Arch gets the pacman package", ARCH, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  assert.match(output, /is installed/);
  assert.match(s.calls(), new RegExp(`^sudo pacman -U --noconfirm \\S+/${FILES.pacman}$`, "m"));
  assert.doesNotMatch(s.calls(), /-Sy/, "a partial upgrade breaks Arch");
  assert.equal(existsSync(s.appimage), false);
});

scenario("Debian and Ubuntu get the deb", DEBIAN, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  assert.match(s.calls(), new RegExp(`^sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y --allow-downgrades \\S+/${FILES.deb}$`, "m"));
  assert.equal(existsSync(s.appimage), false);
});

for (const [manager, call] of [
  ["dnf", "dnf install -y --setopt=localpkg_gpgcheck=0"],
  ["zypper", "zypper --non-interactive install --allow-unsigned-rpm"],
]) {
  scenario(`${manager} gets the rpm`, { commands: { [manager]: `echo ${VERSION} > "$HOME/.db"`, rpm: 'cat "$HOME/.db" 2> /dev/null' } }, async (s) => {
    const { code, output } = await s.run();
    assert.equal(code, 0, output);
    assert.ok(s.calls().includes(`sudo ${call} `), s.calls());
    assert.ok(s.calls().includes(FILES.rpm));
    assert.equal(existsSync(s.appimage), false);
  });
}

scenario("a system with a fixed /usr gets the AppImage", { ...ARCH, root: [...ARCH.root!, "run/ostree-booted"] }, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  assert.ok(existsSync(s.appimage));
  assert.doesNotMatch(s.calls(), /sudo/);
});

scenario("a web engine that is too old means the AppImage", {
  ...DEBIAN, commands: { ...DEBIAN.commands, "apt-cache": 'echo "  Candidate: 2.36.0-2"' },
}, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  assert.match(output, /Using the AppImage: this system has no recent enough WebKitGTK/);
  assert.doesNotMatch(s.calls(), /apt-get install/);
  assert.ok(existsSync(s.appimage));
});

scenario("a package that cannot be installed leaves the AppImage", {
  ...ARCH, commands: { pacman: 'case "$1" in -Si) echo "Version : 2.52.1-1" ;; *) exit 1 ;; esac' },
}, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  assert.match(output, /Using the AppImage: the package could not be installed/);
  assert.ok(existsSync(s.appimage));
});

scenario("a failed update of the package adds no second copy", {
  ...ARCH, commands: { pacman: 'case "$1" in -Si) echo "Version : 2.52.1-1" ;; -Q) echo "kitsubi 9.8.6-1" ;; *) exit 1 ;; esac' },
}, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 1);
  assert.match(output, /Kitsubi 9\.8\.6 is still there/);
  assert.equal(existsSync(s.appimage), false);
});

scenario("the same version is not installed twice", {
  ...ARCH, commands: { pacman: `case "$1" in -Q) echo "kitsubi ${VERSION}-1" ;; esac` },
}, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  assert.match(output, /already installed/);
  assert.doesNotMatch(s.calls(), /sudo/);
});

scenario("a file that is not the published one is refused", {}, async (s) => {
  writeFileSync(path.join(s.packages, FILES.appimage), "something else");
  const { code, output } = await s.run();
  assert.equal(code, 1);
  assert.match(output, /wrong checksum/);
  assert.equal(existsSync(s.appimage), false);
  assert.deepEqual(readdirSync(path.dirname(s.appimage)), []);
});

scenario("a package with the wrong checksum never reaches the package manager", ARCH, async (s) => {
  writeFileSync(path.join(s.packages, FILES.pacman), "something else");
  const { code } = await s.run();
  assert.equal(code, 1);
  assert.doesNotMatch(s.calls(), /pacman -U/);
});

scenario("the package replaces the script's own AppImage and leaves the user's copies", ARCH, async (s) => {
  assert.equal((await s.run(["--appimage"])).code, 0);
  assert.ok(existsSync(s.appimage));
  const autostart = path.join(s.home, ".config/autostart/kitsubi.desktop");
  mkdirSync(path.dirname(autostart), { recursive: true });
  writeFileSync(autostart, `[Desktop Entry]\nExec="${s.appimage}"\n`);
  const own = path.join(s.home, "Applications/Thock.AppImage");
  mkdirSync(path.dirname(own));
  writeFileSync(own, "the user's");
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  for (const gone of [s.appimage, s.menu, s.command]) assert.equal(existsSync(gone), false, gone);
  assert.equal(readFileSync(autostart, "utf8"), "[Desktop Entry]\nExec=/usr/bin/kitsubi\n");
  assert.equal(readFileSync(own, "utf8"), "the user's");
  assert.match(output, /another copy of Kitsubi: .*Thock\.AppImage/);
});

scenario("a command of the same name is left alone", {}, async (s) => {
  mkdirSync(path.dirname(s.command), { recursive: true });
  writeFileSync(s.command, "mine");
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  assert.equal(readFileSync(s.command, "utf8"), "mine");
  assert.match(output, /was left alone/);
});

scenario("other processors and old systems get a clear answer", {
  commands: { uname: 'case "$1" in -m) echo aarch64 ;; *) echo Linux ;; esac' },
}, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 1);
  assert.match(output, /no package for aarch64/);
});

scenario("a glibc that is too old is said before downloading", { commands: { getconf: "echo glibc 2.31" } }, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 1);
  assert.match(output, /too old/);
  assert.doesNotMatch(output, /Downloading/);
});

scenario("a download cut in half runs nothing", {}, async (s) => {
  const script = readFileSync(SCRIPT, "utf8");
  const { output } = await s.run([], script.slice(0, script.lastIndexOf("main ")));
  assert.equal(output, "");
  assert.equal(s.calls(), "");
});

scenario("a newer copy is not replaced by an older one", {
  ...ARCH, commands: { pacman: 'case "$1" in -Q) echo "kitsubi 9.10.0-1" ;; esac' },
}, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  assert.match(output, /Kitsubi 9\.10\.0 is already installed/);
  assert.doesNotMatch(s.calls(), /sudo/);
});

scenario("a pre-release gives way to its version", DEBIAN, async (s) => {
  writeFileSync(path.join(s.home, ".db"), `installed ${VERSION}-rc.1\n`);
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  assert.match(output, new RegExp(`Kitsubi ${VERSION} is installed`));
});

scenario("a manager that did nothing is not a success", {
  ...ARCH, commands: { pacman: 'case "$1 $2" in -Si*) echo "Version : 2.52.1-1" ;; "-Q kitsubi") echo "kitsubi 9.8.6-1" ;; esac' },
}, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 1, output);
  assert.match(output, /Kitsubi 9\.8\.6 is still there/);
});

scenario("a menu entry the user made is left alone, and the package removes only ours", ARCH, async (s) => {
  mkdirSync(path.dirname(s.menu), { recursive: true });
  writeFileSync(s.menu, "mine");
  const other = path.join(path.dirname(s.menu), "kitsubi-appimage.desktop");
  assert.equal((await s.run(["--appimage"])).code, 0);
  assert.ok(existsSync(other));
  assert.equal((await s.run()).code, 0);
  assert.equal(existsSync(other), false);
  assert.equal(existsSync(s.appimage), false);
  assert.equal(readFileSync(s.menu, "utf8"), "mine");
});

scenario("NixOS without appimage-run gets an explanation, not a copy that cannot open", { commands: { "nixos-version": "" } }, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 1);
  assert.match(output, /programs\.appimage\.enable/);
  assert.doesNotMatch(output, /Downloading/);
});

scenario("NixOS with appimage-run opens the AppImage with it", { commands: { "nixos-version": "", "appimage-run": "" } }, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  assert.match(readFileSync(s.menu, "utf8"), new RegExp(`^Exec=appimage-run "${s.appimage}"$`, "m"));
  assert.match(readFileSync(s.command, "utf8"), /exec appimage-run '/);
});

scenario("an AppImage that cannot run here does not replace the old one", {}, async (s) => {
  mkdirSync(path.dirname(s.appimage), { recursive: true });
  writeFileSync(s.appimage, "the old one");
  const broken = "#!/bin/sh\nexit 1\n";
  writeFileSync(path.join(s.packages, FILES.appimage), broken);
  const sums = path.join(s.packages, "../../latest/download/SHA256SUMS");
  const sum = createHash("sha256").update(broken).digest("hex");
  writeFileSync(sums, readFileSync(sums, "utf8").replace(new RegExp(`^\\w+(  ${FILES.appimage})$`, "m"), `${sum}$1`));
  const { code, output } = await s.run();
  assert.equal(code, 1);
  assert.match(output, /cannot run the AppImage/);
  assert.equal(readFileSync(s.appimage, "utf8"), "the old one");
});

scenario("a refused password is told as such, before any download of the package", {
  ...DEBIAN, commands: { ...DEBIAN.commands, sudo: "exit 1", getconf: "echo glibc 2.36" },
}, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 1);
  assert.match(output, /administrator password, and this system is too old/);
  assert.doesNotMatch(output, /Downloading/);
});

scenario("the AppImage does not go in the home of root", { commands: { id: "echo 0" } }, async (s) => {
  const { code, output } = await s.run([], `SUDO_USER=somebody\n${readFileSync(SCRIPT, "utf8")}`);
  assert.equal(code, 1);
  assert.match(output, /without sudo/);
});

scenario("the AppImage next to an installed package says so and keeps the package's command", ARCH, async (s) => {
  assert.equal((await s.run()).code, 0);
  const { code, output } = await s.run(["--appimage"]);
  assert.equal(code, 0, output);
  assert.match(output, new RegExp(`package of Kitsubi ${VERSION} is installed too`));
  assert.equal(existsSync(s.command), false);
});

scenario("Arch without its lists uses the web engine already there", {
  ...ARCH, commands: { pacman: ARCH.commands!.pacman.replace('-Si*) echo "Version         : 2.52.1-1" ;;', '"-Q webkit2gtk-4.1") echo "webkit2gtk-4.1 2.52.1-1" ;;') },
}, async (s) => {
  const { code, output } = await s.run();
  assert.equal(code, 0, output);
  assert.match(s.calls(), /pacman -U/);
});

scenario("only copies of Kitsubi are offered for removal", {}, async (s) => {
  mkdirSync(path.join(s.home, "Downloads"));
  writeFileSync(path.join(s.home, "Downloads/kitsubino-1.0.AppImage"), "");
  writeFileSync(path.join(s.home, "Downloads/Kitsubi_0.7.1_amd64.AppImage"), "");
  const { output } = await s.run();
  assert.doesNotMatch(output, /kitsubino/);
  assert.match(output, /Kitsubi_0\.7\.1/);
});
