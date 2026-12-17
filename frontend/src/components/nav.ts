import { Activity, Boxes, Cpu, FolderTree, Gauge, Gpu, HardDrive, KeyRound, LayoutTemplate, Network, Rocket, Settings, ShieldCheck, SquareTerminal, Wallet, type LucideIcon } from "lucide-react";

export type NavItem = [route: string, label: string, icon: LucideIcon];
export const NAV: [string, NavItem[]][] = [
  ["Workspace", [["overview", "Overview", Gauge], ["new", "Deploy instance", Rocket], ["instances", "My instances", Boxes], ["terminals", "Terminals", SquareTerminal]]],
  ["Compute", [["cpu", "CPU cloud", Cpu], ["gpu", "GPU and CUDA", Gpu], ["templates", "Templates", LayoutTemplate]]],
  ["Infrastructure", [["volumes", "Volumes", HardDrive], ["network", "Networking", Network], ["keys", "SSH keys", KeyRound], ["files", "File access", FolderTree]]],
  ["Account", [["usage", "Usage", Activity], ["billing", "Wallet and billing", Wallet], ["account", "Settings", Settings]]],
];
export const ADMIN: NavItem = ["admin", "Administration", ShieldCheck];
