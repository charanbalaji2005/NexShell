import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight,
  ArrowRight,
  Layers,
  Terminal,
  HardDrive,
  Server,
  Menu,
  X,
  ChevronDown,
} from "lucide-react";

import "./design.css";
import { start } from "./console";
declare const PAGE: {
  title: string;
  accent: string;
  intro: string;
  features: string[][];
};
export function Brand() {
  return (
    <a className="nxbrand" href="/">
      <span>
        <Terminal size={22} strokeWidth={2.6} />
      </span>
      NexShell
    </a>
  );
}
function Stack() {
  return (
    <svg viewBox="0 0 620 580" className="stack" aria-hidden="true">
      <defs>
        <linearGradient id="rim">
          <stop stopColor="#b3d9ff" />
          <stop offset=".45" stopColor="#297eed" />
          <stop offset=".62" stopColor="#c4ebff" />
          <stop offset="1" stopColor="#559eff" />
        </linearGradient>
        <linearGradient id="edge">
          <stop stopColor="#4173b2" />
          <stop offset=".05" stopColor="#14253f" />
          <stop offset=".48" stopColor="#32558e" />
          <stop offset=".5" stopColor="#9cceff" />
          <stop offset=".53" stopColor="#233957" />
          <stop offset=".95" stopColor="#0d1624" />
          <stop offset="1" stopColor="#628fcb" />
        </linearGradient>
        <linearGradient id="plate" x2="1" y2="1">
          <stop stopColor="#142644" />
          <stop offset=".5" stopColor="#254983" />
          <stop offset="1" stopColor="#080e18" />
        </linearGradient>
        <pattern id="grid" width="38" height="38" patternUnits="userSpaceOnUse">
          <path
            d="M38 0H0V38"
            fill="none"
            stroke="#91bfff"
            strokeOpacity=".24"
          />
        </pattern>
        <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="12" />
        </filter>
      </defs>
      <g transform="matrix(.86 .44 -.86 .44 310 260)">
        <rect
          width="720"
          height="720"
          x="-360"
          y="-360"
          fill="url(#grid)"
          opacity=".45"
        />
      </g>
      {[0, 1, 2].map((i) => (
        <g key={i} transform={"translate(310 " + (365 - i * 89) + ")"}>
          <path
            d="M-238 0V24Q-238 34 -224 41L-20 145Q0 156 20 145L224 41Q238 34 238 24V0Z"
            fill="url(#edge)"
            stroke="#6092ca"
          />
          <g transform="matrix(.86 .44 -.86 .44 0 0)">
            <rect
              x="-145"
              y="-145"
              width="290"
              height="290"
              rx="22"
              fill="url(#plate)"
              stroke="url(#rim)"
              strokeWidth="2"
            />
            <rect
              x="-143"
              y="-143"
              width="286"
              height="286"
              rx="21"
              fill="url(#grid)"
            />
            {[125, 134, 141].map((r) => (
              <rect
                key={r}
                x={-r}
                y={-r}
                width={2 * r}
                height={2 * r}
                rx="17"
                fill="none"
                stroke="#acd9ff"
                opacity=".36"
              />
            ))}
            {i === 2 ? (
              <path
                d="M-67 -46L-16 0L-67 46M4 46H79"
                fill="none"
                stroke="#e4f6ff"
                strokeWidth="15"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : (
              <rect
                x="-130"
                y="-130"
                width="260"
                height="260"
                rx="20"
                fill="#248cff"
                filter="url(#glow)"
              />
            )}
          </g>
          {[0, 1, 2].map((j) => (
            <circle
              key={j}
              cx={-197 + j * 13}
              cy={38 + j * 6.6}
              r="3"
              fill="#aaf8ff"
            />
          ))}
          <path d="M70 103l122 -62" stroke="#80d5ff" strokeWidth="3" />
        </g>
      ))}
    </svg>
  );
}
function Landing() {
  const [menu, set] = useState(false);
  return (
    <div className="landing">
      <header>
        <Brand />
        <nav className={menu ? "visible" : ""} onClick={() => set(false)}>
          <a href="#features">Platform</a>
          <a href="#pricing">Pricing</a>
          <a href="#faq">FAQ</a>
        </nav>
        <a className="outlineBtn" href="/app#login">
          Sign in <ArrowUpRight size={16} />
        </a>
        <button aria-label="Navigation" onClick={() => set(!menu)}>
          {menu ? <X /> : <Menu />}
        </button>
      </header>
      <main>
        <section className="hero">
          <div>
            <small>
              <i /> Linux cloud platform
            </small>
            <h1>
              {PAGE.title}
              <br />
              <em>{PAGE.accent}</em>
            </h1>
            <p>{PAGE.intro}</p>
            <div className="actions">
              <a className="blue" href="/app#new">
                Deploy instance <ArrowRight size={19} />
              </a>
              <a href="#features">
                Explore platform <ChevronDown size={16} />
              </a>
            </div>
          </div>
          <Stack />
        </section>
        <section className="strip">
          <span>Linux images</span>
          {["Ubuntu", "Debian", "Fedora", "Alpine", "Rocky Linux"].map((x) => (
            <b key={x}>{x}</b>
          ))}
        </section>
        <section id="features">
          <small>01 / Platform</small>
          <h2>From image to terminal.</h2>
          <div className="trio">
            {PAGE.features.map(([title, body], i) => {
              const Icon = [Layers, Terminal, HardDrive][i];
              return (
                <article key={title}>
                  <Icon size={30} />
                  <h3>{title}</h3>
                  <p>{body}</p>
                </article>
              );
            })}
          </div>
        </section>
        <section id="pricing">
          <small>02 / Pricing</small>
          <h2>Pay for the time you use.</h2>
          <p>
            Compute is billed by the second from your prepaid wallet. Stopped
            instances still incur storage charges. See the current rate for your
            configuration before deployment.
          </p>
          <a className="blue" href="/app#cpu">
            Compare configurations <ArrowRight size={18} />
          </a>
        </section>
        <section id="faq">
          <small>03 / FAQ</small>
          <h2>Common questions</h2>
          {[
            [
              "Is my workspace a VM?",
              "Each workspace is an isolated Linux container with dedicated memory, a CPU quota and a persistent /root volume.",
            ],
            [
              "How do I connect?",
              "Sign in with Google. After deployment, save the SSH command and password, or open the web terminal from My Instances.",
            ],
            [
              "What happens when I delete an instance?",
              "Deletion permanently removes its files and attached disk. Back up your work first.",
            ],
          ].map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </section>
      </main>
      <footer>
        <Brand />
        <a href="/app">Open console ↗</a>
      </footer>
    </div>
  );
}
if (location.pathname.startsWith("/app")) start();
else createRoot(document.getElementById("root")!).render(<Landing />);
