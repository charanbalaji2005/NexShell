import { MongoClient } from "mongodb";
import express from "express";
import { build } from "vite";
import tailwind from "@tailwindcss/vite";
import { writeFile, readFile } from "node:fs/promises";
const db = new MongoClient(
  process.env.MONGO_URI || "mongodb://127.0.0.1:27029",
);
const app = express();
const content = db.db("nexshell").collection("pages");
await content.updateOne(
  { slug: "home" },
  {
    $setOnInsert: {
      title: "Your Linux cloud,",
      accent: "on demand.",
      intro:
        "Launch a Linux workspace, connect over SSH or in your browser, and pay by the second.",
      features: [
        [
          "Choose your Linux",
          "Pick a distribution, set your CPU and memory, and check the hourly price before you deploy.",
        ],
        [
          "Connect your way",
          "Start a browser terminal or copy your own SSH command into your favorite terminal.",
        ],
        [
          "Keep your files",
          "Stop compute when you’re done. Your persistent /root volume stays attached until you delete the instance.",
        ],
      ],
    },
  },
  { upsert: true },
);
app.get("/pages/home", async (_, res) =>
  res.json(await content.findOne({ slug: "home" }, { projection: { _id: 0 } })),
);
const server = app.listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
try {
  const page = await (
    await fetch("http://127.0.0.1:" + server.address().port + "/pages/home")
  ).json();
  await build({
    plugins: [tailwind()],
    define: { PAGE: JSON.stringify(page) },
    build: {
      outDir: "../web",
      emptyOutDir: false,
      assetsInlineLimit: 1000000,
      rollupOptions: {
        input: "main.tsx",
        output: {
          entryFileNames: "experience.js",
          assetFileNames: "experience.[ext]",
        },
      },
    },
  });
  for (const name of ["index", "app"]) {
    const consolePage = name === "app";
    await writeFile(
      "../web/" + name + ".html",
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NexShell · ' +
        (consolePage ? "Cloud Console" : "Linux cloud workspaces") +
        '</title><link rel="icon" href="/static/favicon.svg">' +
        (consolePage
          ? '<link rel="stylesheet" href="/static/style.css?v=nx2"><link rel="stylesheet" href="/static/xterm.css">'
          : "") +
        '<link rel="stylesheet" href="/static/experience.css?v=nx2"></head><body><div id="root"></div><div id="toast" class="toast"></div><script type="module" src="/static/experience.js?v=nx2"></script></body></html>',
    );
  }
} finally {
  server.close();
  await db.close();
}
