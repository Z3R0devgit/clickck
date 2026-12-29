import { device } from "@shared/device";
import { loadValues } from "@shared/settings";
import manifest from "./appmeta/manifest.json";

const APP = manifest.id;
const STORAGE_KEY = "clickck.count";
const RESET_LATCH_KEY = "clickck.reset-setting-consumed";
const CRITICAL_CHANCE = 0.1;
const CRITICAL_TOTAL = 5;
const START_LED_COLOR = "#72D8FFFF";
const BLUE = "#4AA8FFFF";
const GOLD = "#FFD166FF";
const PINK = "#FF8FABFF";

type DrawParams = Parameters<typeof device.DisplayDraw>[0];
type DrawElement = NonNullable<DrawParams["elements"]>[number];

type AnimationKind = "hit" | "critical";

const IDLE_ANIMATION_PATH = "animations/clickck-idle.anim";
const HIT_RETURN_MS = 430;
const CRITICAL_RETURN_MS = 470;
const HIT_ANIMATION_PATHS = [
  "animations/clickck-hit-a.anim",
  "animations/clickck-hit-b.anim",
] as const;
const CRITICAL_ANIMATION_PATHS = [
  "animations/clickck-critical-a.anim",
  "animations/clickck-critical-b.anim",
] as const;

// Native animation runs on the firmware. A gentle loop is the resting state;
// each tap replaces it with one short radial hit, then returns to the calm loop.
let hitAnimationIndex = 0;
let criticalAnimationIndex = 0;
let activeAnimationPath: string | null = IDLE_ANIMATION_PATH;
let activeAnimationLoop = true;

const LEGACY_TEXT_IDS: Array<{ id: string; display: "front" | "back" }> = [
  { id: "title", display: "front" },
  { id: "ticks", display: "front" },
  { id: "clickck-count", display: "front" },
  { id: "front-title", display: "front" },
  { id: "back-title", display: "back" },
  { id: "back-next", display: "back" },
  { id: "back-message", display: "back" },
  { id: "back-controls", display: "back" },
  { id: "back-reset", display: "back" },
  { id: "click-button-label", display: "back" },
  { id: "clickck-title", display: "back" },
  { id: "counter-label", display: "back" },
  { id: "next-10", display: "back" },
  { id: "reset-label", display: "back" },
  { id: "instructions", display: "back" },
  { id: "back-count", display: "back" },
];

const LEGACY_RECT_IDS: Array<{ id: string; display: "front" | "back" }> = [
  { id: "aura-bloom-outer", display: "back" },
  { id: "aura-bloom-inner", display: "back" },
  { id: "aura-ring", display: "back" },
  { id: "idle-aura-outer", display: "back" },
  { id: "idle-aura-glow", display: "back" },
  { id: "idle-aura-ring", display: "back" },
  { id: "button-shadow", display: "back" },
  { id: "button-face", display: "back" },
  { id: "button-highlight", display: "back" },
  { id: "click-button-face", display: "back" },
  { id: "front-top-glow-wash", display: "front" },
  { id: "front-top-glow-core", display: "front" },
  { id: "front-top-glow-edge", display: "front" },
  ...Array.from({ length: 8 }, (_, i) => ({ id: `aura-spark-${i}`, display: "back" as const })),
  ...Array.from({ length: 8 }, (_, i) => ({ id: `critical-spark-${i}`, display: "back" as const })),
];

function readCount(): number {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === null) return 0;
    const value = Number(stored);
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  } catch (err) {
    console.error(`${APP}: could not read saved count: ${String(err)}`);
    return 0;
  }
}

function saveCount(value: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(value));
  } catch (err) {
    console.error(`${APP}: could not save count: ${String(err)}`);
  }
}

function countColor(value: number): string {
  if (value >= 1000) return PINK;
  if (value >= 100) return GOLD;
  if (value >= 25) return "#6EE7B7FF";
  return BLUE;
}

function frontAnimationElement(): DrawElement | null {
  if (activeAnimationPath === null) return null;
  return {
    id: "clickck-front-hit-glow",
    type: "animation",
    path: activeAnimationPath,
    loop: activeAnimationLoop,
    section: "default",
    await_previous_end: false,
    x: 0,
    y: 0,
    align: "top_left",
    display: "front",
    opacity: 100,
    z_index: 2,
  };
}

function frontCountElement(value: number): DrawElement {
  const digits = String(value);
  const font = digits.length <= 6 ? "extra_large" : digits.length <= 8 ? "large" : "small";
  return {
    id: "clickck-front-count",
    type: "text",
    text: digits,
    font,
    color: countColor(value),
    x: 36,
    y: 8,
    align: "center",
    display: "front",
    z_index: 20,
  };
}

function backCountElement(value: number): DrawElement {
  return {
    id: "clickck-back-count",
    type: "text",
    text: String(value),
    font: "large",
    color: countColor(value),
    x: 74,
    y: 40,
    align: "center",
    display: "back",
    z_index: 20,
  };
}

function legacyCleanupElements(): DrawElement[] {
  const elements: DrawElement[] = [];
  for (let i = 0; i < LEGACY_TEXT_IDS.length; i += 1) {
    const item = LEGACY_TEXT_IDS[i];
    elements.push({
      id: item.id,
      type: "text",
      text: "",
      font: "tiny",
      color: "#FFFFFF00",
      x: 0,
      y: 0,
      align: "top_left",
      display: item.display,
      z_index: 0,
    });
  }
  for (let i = 0; i < LEGACY_RECT_IDS.length; i += 1) {
    const item = LEGACY_RECT_IDS[i];
    elements.push({
      id: item.id,
      type: "rectangle",
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      fill: "solid",
      fill_colors: ["#00000000"],
      border_width: 0,
      border_color: "#00000000",
      display: item.display,
      z_index: 0,
    });
  }
  return elements;
}

function main(): void {
  let count = readCount();
  let stopped = false;
  let initialized = false;
  let drawing = false;
  let redrawQueued = false;
  let pendingLedColor: string | null = null;
  let backNeedsDraw = true;
  let needsLegacyCleanup = true;
  let animationReturnTimer: ReturnType<typeof setTimeout> | null = null;
  let animationGeneration = 0;

  let okTapArmed = false;
  let okLongTriggered = false;
  let startTapArmed = false;
  let startLongTriggered = false;

  const report = (err: unknown) => {
    console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);
  };

  async function draw(): Promise<void> {
    if (stopped) return;
    if (drawing) {
      redrawQueued = true;
      return;
    }

    drawing = true;
    try {
      const elements: DrawElement[] = [frontCountElement(count)];
      const animation = frontAnimationElement();
      if (animation !== null) elements.push(animation);
      if (backNeedsDraw) elements.push(backCountElement(count));
      if (needsLegacyCleanup) elements.push(...legacyCleanupElements());

      const params: DrawParams = {
        application_name: APP,
        priority: 50,
        elements,
      };
      const ledColor = pendingLedColor;
      pendingLedColor = null;
      if (ledColor !== null) params.led_notification_color = ledColor;

      const countAtDraw = count;
      await device.DisplayDraw(params);
      if (backNeedsDraw && count === countAtDraw) backNeedsDraw = false;
      needsLegacyCleanup = false;
    } catch (err) {
      report(err);
    } finally {
      drawing = false;
      if (redrawQueued && !stopped) {
        redrawQueued = false;
        void draw().catch(report);
      }
    }
  }

  function requestDraw(ledColor?: string): void {
    if (stopped) return;
    if (ledColor) pendingLedColor = ledColor;
    if (drawing) {
      redrawQueued = true;
      return;
    }
    void draw().catch(report);
  }

  function chooseAnimation(kind: AnimationKind): void {
    activeAnimationLoop = false;
    if (kind === "critical") {
      activeAnimationPath = CRITICAL_ANIMATION_PATHS[criticalAnimationIndex];
      criticalAnimationIndex = (criticalAnimationIndex + 1) % CRITICAL_ANIMATION_PATHS.length;
    } else {
      activeAnimationPath = HIT_ANIMATION_PATHS[hitAnimationIndex];
      hitAnimationIndex = (hitAnimationIndex + 1) % HIT_ANIMATION_PATHS.length;
    }
  }

  function increment(ledColor?: string): void {
    const critical = Math.random() < CRITICAL_CHANCE;
    const awarded = critical ? CRITICAL_TOTAL : 1;
    count = Math.min(Number.MAX_SAFE_INTEGER, count + awarded);
    backNeedsDraw = true;
    saveCount(count);

    // Cancel the previous return timer so rapid taps always restart from the
    // physical Start-button origin instead of queuing behind an older effect.
    if (animationReturnTimer !== null) {
      clearTimeout(animationReturnTimer);
      animationReturnTimer = null;
    }
    const generation = ++animationGeneration;
    chooseAnimation(critical ? "critical" : "hit");
    requestDraw(ledColor);

    // The hit is a single, non-looping wave. When it finishes, restore the
    // low-intensity breathing idle animation. A newer tap invalidates this timer.
    const returnDelay = critical ? CRITICAL_RETURN_MS : HIT_RETURN_MS;
    animationReturnTimer = setTimeout(() => {
      animationReturnTimer = null;
      if (stopped || generation !== animationGeneration) return;
      activeAnimationPath = IDLE_ANIMATION_PATH;
      activeAnimationLoop = true;
      requestDraw();
    }, returnDelay);
  }

  const unbind = listen("input", (event) => {
    if (stopped || !initialized) return;

    if (event.key === "back" && event.action === "short") {
      stopped = true;
      animationGeneration += 1;
      if (animationReturnTimer !== null) {
        clearTimeout(animationReturnTimer);
        animationReturnTimer = null;
      }
      setTimeout(unbind, 0);
      return;
    }

    if (event.key === "ok") {
      if (event.action === "press") {
        okTapArmed = true;
        okLongTriggered = false;
      } else if (event.action === "long" || event.action === "repeat") {
        okLongTriggered = true;
        okTapArmed = false;
      } else if (event.action === "short") {
        const isTap = okTapArmed && !okLongTriggered;
        okTapArmed = false;
        okLongTriggered = false;
        if (isTap) increment();
      }
      return;
    }

    if (event.key === "start") {
      if (event.action === "press") {
        startTapArmed = true;
        startLongTriggered = false;
      } else if (event.action === "long" || event.action === "repeat") {
        startLongTriggered = true;
        startTapArmed = false;
      } else if (event.action === "short") {
        const isTap = startTapArmed && !startLongTriggered;
        startTapArmed = false;
        startLongTriggered = false;
        if (isTap) increment(START_LED_COLOR);
      }
      return;
    }

    // Encoder input is intentionally ignored. No reset or decrement action exists.
  });

  async function initialize(): Promise<void> {
    try {
      const values = await loadValues();
      if (values !== null) {
        const deleteRequested = values.delete_clicks_next_launch === true;
        const alreadyConsumed = localStorage.getItem(RESET_LATCH_KEY) === "1";
        if (deleteRequested && !alreadyConsumed) {
          count = 0;
          saveCount(count);
          localStorage.setItem(RESET_LATCH_KEY, "1");
          backNeedsDraw = true;
        } else if (!deleteRequested && alreadyConsumed) {
          localStorage.setItem(RESET_LATCH_KEY, "0");
        }
      } else {
        console.error(`${APP}: setup settings unavailable; saved clicks were kept.`);
      }
    } catch (err) {
      report(err);
    }

    try {
      await device.DisplayClear({ application_name: APP });
      needsLegacyCleanup = false;
    } catch (err) {
      report(err);
      needsLegacyCleanup = true;
    }
    initialized = true;
    requestDraw();
  }

  void initialize().catch(report);
}

main();
