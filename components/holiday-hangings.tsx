import type { HolidayId } from "@/lib/holiday";

type HangingKind =
  | "santa"
  | "tree"
  | "bauble"
  | "stocking"
  | "snowman"
  | "lantern"
  | "fu"
  | "firecracker"
  | "flower-lantern"
  | "willow"
  | "mugwort"
  | "sachet"
  | "zongzi"
  | "magpie"
  | "silk"
  | "moon-lantern"
  | "mooncake"
  | "rabbit"
  | "chrysanthemum"
  | "dogwood"
  | "dumpling"
  | "cypress"
  | "porridge"
  | "firework"
  | "heart"
  | "rose"
  | "egg"
  | "bunny"
  | "pumpkin"
  | "bat"
  | "turkey"
  | "maple";

const SETS: Record<HolidayId, HangingKind[]> = {
  christmas: ["santa", "tree", "bauble", "stocking", "snowman"],
  newyear: ["firework", "lantern", "fu", "bauble"],
  laba: ["porridge", "sachet", "dumpling"],
  chuxi: ["lantern", "fu", "firecracker", "dumpling"],
  spring: ["lantern", "fu", "firecracker", "flower-lantern"],
  yuanxiao: ["flower-lantern", "lantern", "dumpling"],
  qingming: ["willow", "willow", "cypress"],
  duanwu: ["mugwort", "sachet", "zongzi"],
  qixi: ["magpie", "silk", "heart"],
  midautumn: ["moon-lantern", "mooncake", "rabbit"],
  chongyang: ["chrysanthemum", "dogwood", "maple"],
  dongzhi: ["dumpling", "cypress", "snowman"],
  valentine: ["heart", "rose", "heart"],
  easter: ["egg", "bunny", "egg"],
  halloween: ["pumpkin", "bat", "pumpkin"],
  thanksgiving: ["turkey", "maple", "pumpkin"],
};

const CORNERS: Record<HolidayId, [HangingKind, HangingKind, HangingKind]> = {
  christmas: ["santa", "tree", "stocking"],
  newyear: ["firework", "lantern", "fu"],
  laba: ["porridge", "sachet", "dumpling"],
  chuxi: ["lantern", "fu", "firecracker"],
  spring: ["lantern", "fu", "firecracker"],
  yuanxiao: ["flower-lantern", "lantern", "dumpling"],
  qingming: ["willow", "cypress", "willow"],
  duanwu: ["mugwort", "zongzi", "sachet"],
  qixi: ["magpie", "silk", "heart"],
  midautumn: ["moon-lantern", "rabbit", "mooncake"],
  chongyang: ["chrysanthemum", "dogwood", "maple"],
  dongzhi: ["dumpling", "cypress", "snowman"],
  valentine: ["heart", "rose", "heart"],
  easter: ["bunny", "egg", "bunny"],
  halloween: ["pumpkin", "bat", "pumpkin"],
  thanksgiving: ["turkey", "maple", "pumpkin"],
};

function StringTop() {
  return (
    <>
      <path d="M20 0v8" stroke="#8a6a45" strokeWidth="1.4" />
      <circle cx="20" cy="9" r="1.6" fill="#c9a36a" />
    </>
  );
}

function Art({ kind }: { kind: HangingKind }) {
  if (kind === "santa") {
    return (
      <g>
        <StringTop />
        <path d="M11 24c2-10 16-10 18 0" fill="#c62828" />
        <circle cx="29" cy="14" r="3" fill="#fff8f2" />
        <rect x="10" y="23" width="20" height="4" rx="2" fill="#fff8f2" />
        <circle cx="20" cy="31" r="6.5" fill="#f3c7a8" />
        <path d="M13 33c2 8 12 8 14 0" fill="#fff" />
        <circle cx="18" cy="30" r="1" fill="#3a2a22" />
        <circle cx="22" cy="30" r="1" fill="#3a2a22" />
        <path d="M12 38h16v10H12z" fill="#c62828" />
        <rect x="18" y="38" width="4" height="10" fill="#1b5e3b" />
      </g>
    );
  }
  if (kind === "tree") {
    return (
      <g>
        <StringTop />
        <path d="M20 12l4 6h-8z" fill="#f0c14a" />
        <path d="M20 16l9 10H11z" fill="#1b5e3b" />
        <path d="M20 24l11 12H9z" fill="#217346" />
        <path d="M20 33l12 12H8z" fill="#1b5e3b" />
        <rect x="18" y="45" width="4" height="5" fill="#8a5a32" />
        <circle cx="16" cy="28" r="1.4" fill="#c62828" />
        <circle cx="24" cy="32" r="1.4" fill="#f0c14a" />
        <circle cx="18" cy="38" r="1.4" fill="#c62828" />
      </g>
    );
  }
  if (kind === "bauble") {
    return (
      <g>
        <StringTop />
        <rect x="17" y="12" width="6" height="4" rx="1" fill="#d4a017" />
        <circle cx="20" cy="28" r="12" fill="#c62828" />
        <path d="M12 26c4 3 12 3 16 0" fill="none" stroke="#f6d98a" strokeWidth="2" />
        <circle cx="16" cy="24" r="2" fill="#fff" opacity="0.55" />
      </g>
    );
  }
  if (kind === "stocking") {
    return (
      <g>
        <StringTop />
        <path d="M14 14h12v18c0 6-4 10-8 10-3 0-6-2-6-6 0-3 3-4 6-4h2V14z" fill="#c62828" />
        <path d="M14 14h12v5H14z" fill="#fff8f2" />
      </g>
    );
  }
  if (kind === "snowman") {
    return (
      <g>
        <StringTop />
        <circle cx="20" cy="20" r="6" fill="#f7fbff" stroke="#c5d4e0" />
        <circle cx="20" cy="34" r="9" fill="#f7fbff" stroke="#c5d4e0" />
        <circle cx="18" cy="19" r="1" fill="#243140" />
        <circle cx="22" cy="19" r="1" fill="#243140" />
        <path d="M20 21l5 1-5 1z" fill="#e07a2f" />
        <rect x="15" y="12" width="10" height="3" fill="#1b5e3b" />
      </g>
    );
  }
  if (kind === "lantern" || kind === "flower-lantern" || kind === "moon-lantern") {
    const body = kind === "moon-lantern" ? "#f0c14a" : kind === "flower-lantern" ? "#e85d04" : "#c62828";
    return (
      <g>
        <StringTop />
        <rect x="16" y="12" width="8" height="3" rx="1" fill="#d4a017" />
        <ellipse cx="20" cy="28" rx="11" ry="13" fill={body} />
        <path d="M12 28h16M20 15v26" stroke="#f6d98a" strokeWidth="1.2" />
        <path d="M17 41h6v5h-6z" fill="#d4a017" />
        <path d="M20 46v5" stroke="#c62828" strokeWidth="1.4" />
      </g>
    );
  }
  if (kind === "fu") {
    return (
      <g>
        <StringTop />
        <rect x="9" y="13" width="22" height="28" rx="2" fill="#c62828" />
        <rect x="12" y="16" width="16" height="22" rx="1" fill="#9b1c1c" />
        <text x="20" y="32" textAnchor="middle" fontSize="13" fill="#f0c14a" fontWeight="700">
          福
        </text>
      </g>
    );
  }
  if (kind === "firecracker") {
    return (
      <g>
        <StringTop />
        <rect x="15" y="14" width="4" height="28" rx="1.5" fill="#c62828" />
        <rect x="21" y="16" width="4" height="26" rx="1.5" fill="#9b1c1c" />
        <path d="M15 20h4M15 26h4M15 32h4M21 22h4M21 28h4M21 34h4" stroke="#f0c14a" strokeWidth="1" />
      </g>
    );
  }
  if (kind === "willow") {
    return (
      <g>
        <StringTop />
        <path d="M20 12c-1 10-8 16-8 24" fill="none" stroke="#2f7d4a" strokeWidth="2" />
        <path d="M20 12c1 12 8 16 7 26" fill="none" stroke="#3d8b5a" strokeWidth="2" />
        <path d="M20 14c0 12-2 20-1 28" fill="none" stroke="#24653b" strokeWidth="2" />
        <ellipse cx="12" cy="30" rx="3" ry="6" fill="#7aa36a" transform="rotate(-20 12 30)" />
        <ellipse cx="28" cy="32" rx="3" ry="6" fill="#8fbc8f" transform="rotate(18 28 32)" />
      </g>
    );
  }
  if (kind === "mugwort") {
    return (
      <g>
        <StringTop />
        <path d="M20 12v30" stroke="#3d6b3a" strokeWidth="2" />
        <path d="M20 18c-8 2-10 8-8 12M20 24c8 2 10 8 8 12M20 30c-7 2-8 7-6 10" fill="#2f7d4a" />
        <path d="M14 42h12" stroke="#c62828" strokeWidth="2" />
      </g>
    );
  }
  if (kind === "sachet" || kind === "dogwood") {
    return (
      <g>
        <StringTop />
        <path d="M12 18h16l-2 22H14z" fill={kind === "dogwood" ? "#c46b2c" : "#1f7a4d"} />
        <path d="M12 18c2 4 14 4 16 0" fill="#f0c14a" />
        <circle cx="20" cy="30" r="3" fill="#f6d98a" />
      </g>
    );
  }
  if (kind === "zongzi") {
    return (
      <g>
        <StringTop />
        <path d="M20 14l12 28H8z" fill="#2f7d4a" />
        <path d="M20 20l7 18H13z" fill="#3d8b5a" />
        <path d="M14 34h12" stroke="#f6d98a" strokeWidth="1.4" />
      </g>
    );
  }
  if (kind === "magpie") {
    return (
      <g>
        <StringTop />
        <ellipse cx="20" cy="28" rx="10" ry="7" fill="#2c3a4a" />
        <circle cx="28" cy="24" r="4" fill="#2c3a4a" />
        <path d="M30 24h6" stroke="#d4a017" strokeWidth="1.4" />
        <path d="M10 28c-4 2-6 6-4 8" fill="#1a242e" />
        <circle cx="29" cy="23" r="1" fill="#fff" />
      </g>
    );
  }
  if (kind === "silk") {
    return (
      <g>
        <StringTop />
        <path d="M12 14c4 8-2 14 2 22" stroke="#d46a8c" strokeWidth="2.2" fill="none" />
        <path d="M20 14c-3 8 3 14-1 24" stroke="#f0c14a" strokeWidth="2.2" fill="none" />
        <path d="M28 14c-4 8 2 14-2 22" stroke="#6e2a48" strokeWidth="2.2" fill="none" />
      </g>
    );
  }
  if (kind === "mooncake") {
    return (
      <g>
        <StringTop />
        <circle cx="20" cy="28" r="12" fill="#d4a017" />
        <circle cx="20" cy="28" r="7" fill="#f6e2a8" />
        <path d="M20 22v12M14 28h12" stroke="#a56a1c" strokeWidth="1.2" />
      </g>
    );
  }
  if (kind === "rabbit") {
    return (
      <g>
        <StringTop />
        <ellipse cx="15" cy="16" rx="3" ry="8" fill="#f4e4d4" />
        <ellipse cx="25" cy="16" rx="3" ry="8" fill="#f4e4d4" />
        <circle cx="20" cy="30" r="10" fill="#f7efe6" />
        <circle cx="17" cy="29" r="1.2" fill="#3a2a22" />
        <circle cx="23" cy="29" r="1.2" fill="#3a2a22" />
        <ellipse cx="20" cy="33" rx="2" ry="1.3" fill="#e8a0a0" />
      </g>
    );
  }
  if (kind === "chrysanthemum") {
    return (
      <g>
        <StringTop />
        <circle cx="20" cy="28" r="5" fill="#e0a15a" />
        <circle cx="20" cy="18" r="5" fill="#f0c48a" />
        <circle cx="20" cy="38" r="5" fill="#f0c48a" />
        <circle cx="11" cy="28" r="5" fill="#f0c48a" />
        <circle cx="29" cy="28" r="5" fill="#f0c48a" />
        <circle cx="20" cy="28" r="3" fill="#a45520" />
      </g>
    );
  }
  if (kind === "dumpling") {
    return (
      <g>
        <StringTop />
        <ellipse cx="20" cy="30" rx="12" ry="9" fill="#fff8f0" stroke="#d9c4a8" />
        <path d="M10 28c4-6 16-6 20 0" fill="none" stroke="#c4a484" strokeWidth="1.4" />
        <path d="M14 30c3-3 9-3 12 0" fill="none" stroke="#c4a484" strokeWidth="1.2" />
      </g>
    );
  }
  if (kind === "cypress") {
    return (
      <g>
        <StringTop />
        <path d="M20 12v32" stroke="#3d5a3a" strokeWidth="2" />
        <path d="M20 18l-8 8M20 18l8 8M20 26l-9 9M20 26l9 9M20 34l-8 8M20 34l8 8" stroke="#2f7d4a" strokeWidth="2" />
      </g>
    );
  }
  if (kind === "porridge") {
    return (
      <g>
        <StringTop />
        <path d="M10 24h20l-2 16H12z" fill="#c4843a" />
        <ellipse cx="20" cy="24" rx="10" ry="4" fill="#f3e0c4" />
        <circle cx="16" cy="24" r="1.4" fill="#9b1c1c" />
        <circle cx="22" cy="23" r="1.4" fill="#d4a017" />
      </g>
    );
  }
  if (kind === "firework") {
    return (
      <g>
        <StringTop />
        <path d="M20 28l0-12M20 28l10-6M20 28l8 8M20 28l-10 6M20 28l-8-8" stroke="#d4a017" strokeWidth="1.6" />
        <circle cx="20" cy="28" r="3" fill="#c62828" />
        <circle cx="20" cy="14" r="2" fill="#f0c14a" />
        <circle cx="31" cy="21" r="2" fill="#c62828" />
        <circle cx="29" cy="37" r="2" fill="#f0c14a" />
      </g>
    );
  }
  if (kind === "heart") {
    return (
      <g>
        <StringTop />
        <path d="M20 40c-10-8-12-16-6-20 3-2 6 0 6 3 0-3 3-5 6-3 6 4 4 12-6 20z" fill="#d6336c" />
      </g>
    );
  }
  if (kind === "rose") {
    return (
      <g>
        <StringTop />
        <circle cx="20" cy="24" r="8" fill="#d6336c" />
        <circle cx="20" cy="24" r="4" fill="#f06595" />
        <path d="M20 32v14" stroke="#2f7d4a" strokeWidth="2" />
        <path d="M20 38c-6 0-8 4-8 4" fill="#2f7d4a" />
      </g>
    );
  }
  if (kind === "egg") {
    return (
      <g>
        <StringTop />
        <ellipse cx="20" cy="30" rx="10" ry="13" fill="#d0bdf4" />
        <path d="M12 28c4 3 12 3 16 0" fill="none" stroke="#8fbc8f" strokeWidth="2" />
        <circle cx="16" cy="26" r="1.6" fill="#7c5cbf" />
        <circle cx="23" cy="32" r="1.6" fill="#f0c14a" />
      </g>
    );
  }
  if (kind === "bunny") {
    return (
      <g>
        <StringTop />
        <ellipse cx="15" cy="16" rx="3" ry="8" fill="#f7efe6" />
        <ellipse cx="25" cy="16" rx="3" ry="8" fill="#f7efe6" />
        <circle cx="20" cy="30" r="10" fill="#fff8f2" />
        <circle cx="17" cy="29" r="1.2" fill="#3a2a22" />
        <circle cx="23" cy="29" r="1.2" fill="#3a2a22" />
        <ellipse cx="20" cy="33" rx="2" ry="1.3" fill="#e8a0a0" />
      </g>
    );
  }
  if (kind === "pumpkin") {
    return (
      <g>
        <StringTop />
        <ellipse cx="20" cy="30" rx="13" ry="11" fill="#d9480f" />
        <path d="M20 19v22M12 24c4 4 4 12 0 16M28 24c-4 4-4 12 0 16" fill="none" stroke="#9a3412" strokeWidth="1.2" />
        <rect x="18" y="14" width="4" height="6" fill="#3b2418" />
        <path d="M15 28h3M22 28h3M16 34c2 2 6 2 8 0" stroke="#3b2418" strokeWidth="1.3" />
      </g>
    );
  }
  if (kind === "bat") {
    return (
      <g>
        <StringTop />
        <path d="M8 28c4-8 8-4 12-2 4-2 8-6 12 2-6 2-8 8-12 8s-6-6-12-8z" fill="#3b2418" />
        <circle cx="18" cy="27" r="1" fill="#f4a261" />
        <circle cx="22" cy="27" r="1" fill="#f4a261" />
      </g>
    );
  }
  if (kind === "turkey") {
    return (
      <g>
        <StringTop />
        <path d="M10 30c0-10 20-10 20 0 0 8-20 8-20 0z" fill="#b86a2b" />
        <circle cx="28" cy="24" r="5" fill="#d0893c" />
        <path d="M32 24h4" stroke="#c62828" strokeWidth="1.5" />
        <path d="M12 22c-2-6 4-8 6-4M16 18c0-6 6-6 6 0" fill="#c46b2c" />
      </g>
    );
  }
  return (
    <g>
      <StringTop />
      <path d="M20 14c8 6 10 16 0 28-10-12-8-22 0-28z" fill="#c46b2c" />
      <path d="M20 16v24" stroke="#8f501c" strokeWidth="1.2" />
    </g>
  );
}

export function holidayHangingSet(id: HolidayId) {
  return SETS[id];
}

export function holidayCornerHangings(id: HolidayId) {
  return CORNERS[id];
}

export function HolidayHanging({ kind, size = 28 }: { kind: HangingKind; size?: number }) {
  return (
    <svg viewBox="0 0 40 52" width={size} height={Math.round(size * 1.3)} aria-hidden>
      <Art kind={kind} />
    </svg>
  );
}

export type { HangingKind };
