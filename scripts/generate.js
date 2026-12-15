
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const config = require("../profile/config.json");

const ROOT = path.join(__dirname, "..");
const OUTPUT = path.join(ROOT, "assets");
const USER = config.username;
const TOKEN = process.env.GITHUB_TOKEN || "";

fs.mkdirSync(OUTPUT, { recursive: true });

const C = {
  bg: "#0d1117",
  card: "#161b22",
  border: "#30363d",
  text: "#e6edf3",
  muted: "#8b949e",
  green: ["#0e4429", "#006d32", "#26a641", "#39d353"],
  accent: "#39d353"
};

function escapeXML(value = "") {
  return String(value).replace(/[<>&'"]/g, c => ({
    "<": "&lt;", ">": "&gt;", "&": "&amp;",
    "'": "&apos;", '"': "&quot;"
  })[c]);
}

function save(name, svg) {
  fs.writeFileSync(
    path.join(OUTPUT, name),
    svg,
    "utf8"
  );
}

function documentSVG(content, height = 180) {
  return `<svg xmlns="http://www.w3.org/2000/svg"
    width="1000" height="${height}" viewBox="0 0 1000 ${height}">
    <style>
      text { font-family: Arial, sans-serif; }
      .title { fill:${C.text}; font-size:23px; font-weight:bold; }
      .body { fill:${C.text}; font-size:16px; }
      .muted { fill:${C.muted}; font-size:13px; }
      .square { rx:3; }
    </style>
    <rect width="1000" height="${height}" rx="15"
      fill="${C.card}" stroke="${C.border}"/>
    ${content}
  </svg>`;
}

function square(x, y, size, color, delay = 0) {
  return `<rect class="square" x="${x}" y="${y}"
    width="${size}" height="${size}" fill="${color}">
    <animate attributeName="opacity"
      values="0;1;1;0;0" dur="8s"
      begin="${delay}s" repeatCount="indefinite"/>
  </rect>`;
}

function heading(text, x = 30, y = 40) {
  return `<text class="title" x="${x}" y="${y}">
    ${escapeXML(text)}</text>`;
}

async function getGitHub(endpoint) {
  const response = await fetch(
    `https://api.github.com/${endpoint}`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Darsha2005-Profile",
        ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {})
      }
    }
  );

  if (!response.ok) {
    throw new Error(
      `GitHub API error ${response.status}: ${endpoint}`
    );
  }

  return response.json();
}

// 1. PIXEL AVATAR
async function createAvatar() {
  const avatarPath = path.join(ROOT, config.avatar);

  if (!fs.existsSync(avatarPath)) {
    console.log("Avatar not found. Skipping pixel avatar.");
    return;
  }

  const { data, info } = await sharp(avatarPath)
    .resize(40, 40, { fit: "cover" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  let cells = "";

  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const i = (y * 40 + x) * info.channels;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      const brightness = (r + g + b) / 3;
      const color = brightness > 205 ? "#f0f6fc"
        : brightness > 145 ? "#8b949e"
        : brightness > 75 ? "#484f58"
        : "#161b22";

      cells += `<rect x="${x * 8}" y="${y * 8}"
        width="7" height="7" rx="1" fill="${color}"/>`;
    }
  }

  save("avatar.svg", documentSVG(`
    <text class="title" x="30" y="38">PROFILE PIXEL ART</text>
    <g transform="translate(340 50)">${cells}</g>
    <text class="body" x="500" y="160">40 × 40 PIXEL GRID</text>
  `, 400));
}

// 2. ANIMATED HEADER
function createHeader() {
  const name = config.name;
  const letters = [...name];
  let blocks = "";

  letters.forEach((letter, i) => {
    blocks += `<text x="${60 + i * 34}" y="125"
      fill="${C.text}" font-size="35"
      font-weight="bold" opacity="0">
      ${escapeXML(letter)}
      <animate attributeName="opacity"
        values="0;1;1;0" dur="8s"
        begin="${i * 0.15}s" repeatCount="indefinite"/>
    </text>`;
  });

  save("header.svg", documentSVG(`
    <text class="muted" x="40" y="42">HELLO WORLD, I'M</text>
    ${blocks}
    <text class="body" x="40" y="165">
      ${escapeXML(config.title)}
    </text>
    <text class="muted" x="40" y="195">
      ${escapeXML(config.tagline)}
    </text>
    <text fill="${C.green[3]}" x="40" y="230"
      font-size="14">● AVAILABLE FOR LEARNING & BUILDING</text>
  `, 260));
}

// 3. ABOUT ME
function createAbout() {
  let lines = `
    <path d="M55 65 V${65 + config.about.length * 37}"
      stroke="${C.green[2]}" stroke-width="3"
      stroke-dasharray="5 5"/>`;

  config.about.forEach((item, i) => {
    const y = 78 + i * 37;
    lines += `
      <circle cx="55" cy="${y - 5}" r="6"
        fill="${C.green[3]}"/>
      <text class="body" x="80" y="${y}">
        ${escapeXML(item)}
      </text>`;
  });

  save("about.svg", documentSVG(`
    ${heading("git log --about-me")}
    ${lines}
  `, 80 + config.about.length * 37));
}

// 4. TECH STACK
function createStack() {
  let blocks = "";

  config.skills.forEach((skill, i) => {
    const x = 30 + (i % 5) * 190;
    const y = 65 + Math.floor(i / 5) * 55;

    blocks += `
      <rect x="${x}" y="${y}" width="170" height="38"
        rx="7" fill="${C.bg}" stroke="${C.green[2]}">
        <animate attributeName="opacity"
          values="0;1;1" dur="5s"
          begin="${i * 0.2}s" repeatCount="indefinite"/>
      </rect>
      <text class="body" x="${x + 15}" y="${y + 25}">
        ${escapeXML(skill)}
      </text>`;
  });

  const height = 90 + Math.ceil(config.skills.length / 5) * 55;

  save("stack.svg", documentSVG(`
    ${heading("my tech stack")}
    ${blocks}
  `, height));
}

// 5. GITHUB STATS
function createStats(stats) {
  const entries = [
    ["Repositories", stats.repos],
    ["Stars", stats.stars],
    ["Followers", stats.followers],
    ["Following", stats.following],
    ["Public gists", stats.gists]
  ];

  let content = heading("github statistics");
  const max = Math.max(1, ...entries.map(e => e[1]));

  entries.forEach(([label, value], i) => {
    const x = 45 + i * 190;
    const height = Math.max(8, (value / max) * 90);

    content += `
      <rect x="${x}" y="${155 - height}" width="65"
        height="${height}" rx="5" fill="${C.green[2]}">
        <animate attributeName="y"
          from="155" to="${155 - height}"
          dur="1.5s" begin="${i * 0.2}s"
          fill="freeze"/>
      </rect>
      <text class="body" x="${x}" y="175">${value}</text>
      <text class="muted" x="${x - 5}" y="198">${label}</text>`;
  });

  save("stats.svg", documentSVG(content, 230));
}

// 6. PROGRAMMING LANGUAGES
function createLanguages(languages) {
  const entries = Object.entries(languages);
  const total = entries.reduce((sum, e) => sum + e[1], 0) || 1;

  let content = heading("language contribution grid");
  let index = 0;

  entries.forEach(([language, bytes]) => {
    const percentage = Math.round(bytes / total * 100);
    const count = Math.round(percentage);

    for (let j = 0; j < count; j++) {
      const x = 30 + (index % 50) * 18;
      const y = 65 + Math.floor(index / 50) * 22;
      content += square(x, y, 13, C.green[2], index * 0.015);
      index++;
    }

    content += `<text class="muted" x="${30 + entries.indexOf(entries.find(e => e[0] === language)) * 180}" y="145">
      ${escapeXML(language)} ${percentage}%
    </text>`;
  });

  while (index < 100) {
    const x = 30 + (index % 50) * 18;
    const y = 65 + Math.floor(index / 50) * 22;
    content += square(x, y, 13, C.border, index * 0.015);
    index++;
  }

  save("languages.svg", documentSVG(content, 180));
}

// 7. CONTRIBUTION CALENDAR
function createCalendar(days) {
  let content = heading("contribution activity");

  days.forEach((day, i) => {
    const x = 30 + (i % 53) * 17;
    const y = 60 + Math.floor(i / 53) * 17;
    const level = day.count > 10 ? 3
      : day.count > 5 ? 2
      : day.count > 0 ? 1 : 0;

    content += square(
      x, y, 12,
      level ? C.green[level] : C.border,
      i * 0.01
    );
  });

  save("calendar.svg", documentSVG(content, 250));
}

// 8. PROJECT CARDS
function createProjects() {
  let content = heading("featured projects");

  config.projects.slice(0, 4).forEach((project, i) => {
    const x = 30 + (i % 2) * 480;
    const y = 60 + Math.floor(i / 2) * 105;

    content += `
      <rect x="${x}" y="${y}" width="450" height="85"
        rx="10" fill="${C.bg}" stroke="${C.border}"/>
      <text class="body" x="${x + 18}" y="${y + 32}">
        ${escapeXML(project.name)}
      </text>
      <text class="muted" x="${x + 18}" y="${y + 55}">
        ${escapeXML(project.description)}
      </text>
      <text fill="${C.green[3]}" x="${x + 18}" y="${y + 74}"
        font-size="11">
        ${escapeXML(project.repo ? "VIEW REPOSITORY →" : "COMING SOON")}
      </text>`;
  });

  save("projects.svg", documentSVG(content, 280));
}

// 9. FOOTER
function createFooter() {
  let blocks = "";

  for (let i = 0; i < 30; i++) {
    blocks += square(30 + i * 20, 65, 13, C.green[2], i * 0.08);
  }

  save("footer.svg", documentSVG(`
    <text class="muted" x="30" y="38">
      $ git push origin main
    </text>
    ${blocks}
    <text class="body" x="30" y="120">
      Everything up-to-date ✓
    </text>
  `, 150));
}

// 10. FETCH REAL GITHUB DATA & GENERATE ALL CARDS
async function main() {
  console.log("🚀 Building Darshan's GitHub profile...");

  try {
    const [user, repositories, events] = await Promise.all([
      getGitHub(`users/${USER}`),
      getGitHub(`users/${USER}/repos?per_page=100&sort=updated`),
      getGitHub(`users/${USER}/events/public?per_page=100`)
    ]);

    const stats = {
      repos: user.public_repos || 0,
      stars: repositories.reduce(
        (sum, repo) => sum + repo.stargazers_count, 0
      ),
      followers: user.followers || 0,
      following: user.following || 0,
      gists: user.public_gists || 0
    };

    const languages = {};

    for (const repo of repositories) {
      if (!repo.fork) {
        const repoLanguages = await getGitHub(
          `repos/${USER}/${repo.name}/languages`
        );

        for (const [language, bytes] of Object.entries(repoLanguages)) {
          languages[language] = (languages[language] || 0) + bytes;
        }
      }
    }

    const activity = new Map();

    for (const event of events) {
      const date = event.created_at.slice(0, 10);
      activity.set(date, (activity.get(date) || 0) + 1);
    }

    const days = [];

    for (let i = 364; i >= 0; i--) {
      const date = new Date();
      date.setDate(date.getDate() - i);

      const key = date.toISOString().slice(0, 10);

      days.push({
        date: key,
        count: activity.get(key) || 0
      });
    }

    await createAvatar();

    createHeader();
    createAbout();
    createStack();
    createStats(stats);
    createLanguages(languages);
    createCalendar(days);
    createProjects();
    createFooter();

    console.log("✅ All profile cards generated!");
    console.log("📁 Output folder: assets/");
  } catch (error) {
    console.error("❌ Generation failed:", error.message);
    process.exitCode = 1;
  }
}

main();
