import React, { useEffect, useRef, useState, useCallback } from 'react';

const PLAYER_W = 16;
const PLAYER_H = 20;
const GRAVITY = 1450;
const MOVE_SPEED = 270;
const JUMP_VELOCITY = -560;
const DOUBLE_JUMP_VELOCITY = -540;
const SPRING_VELOCITY = -790;
const MAX_FALL_SPEED = 780;
const WALL_SLIDE_SPEED = 52;
const MAX_SAFE_GAP = 125;
const MAX_WEB_RANGE = 260;
const PB_STORAGE_KEY = 'harish_climber_pb';
const PARTICLE_COUNT = 18;

const LEVELS = [
  {
    id: 1,
    name: '01 // CLEAN CLIMB',
    fragile: false,
    spikes: false,
    dodgingStones: false,
    invertZone: false,
    trollSummit: false,
    drones: false,
  },
  {
    id: 2,
    name: '02 // FRAGILE STACK',
    fragile: true,
    spikes: false,
    dodgingStones: false,
    invertZone: false,
    trollSummit: false,
    drones: false,
  },
  {
    id: 3,
    name: '03 // SPIKE PROTOCOL',
    fragile: false,
    spikes: true,
    dodgingStones: true,
    invertZone: false,
    trollSummit: false,
    drones: false,
  },
  {
    id: 4,
    name: '04 // TROLL SUMMIT',
    fragile: false,
    spikes: true,
    dodgingStones: false,
    invertZone: true,
    trollSummit: true,
    drones: false,
  },
  {
    id: 5,
    name: '05 // LEVEL DEVIL',
    fragile: true,
    spikes: true,
    dodgingStones: true,
    invertZone: false,
    trollSummit: true,
    drones: true,
  },
];

const PLATFORM_SELECTORS = [
  '.contact-form',
  '.social-link',
  '.experience-item',
  '.project-card',
  '.skill-tag',
  '.tech-pill',
  '.btn',
  '.section-title',
  '.hero-title',
  '.hero-tagline',
].join(', ');

function readStoredPB() {
  try {
    const raw = window.localStorage.getItem(PB_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredPB(seconds) {
  try {
    window.localStorage.setItem(PB_STORAGE_KEY, seconds.toFixed(2));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

/**
 * Builds platforms, stepping stones, checkpoints, spikes, and drones for the active level.
 */
function buildLevelGeometry(levelConfig) {
  const scrollY = window.scrollY;
  const scrollX = window.scrollX;
  const docHeight = document.documentElement.scrollHeight;
  const viewWidth = document.documentElement.clientWidth;

  const platforms = [];
  const seen = new Set();
  let totalSkills = 0;

  document.querySelectorAll(PLATFORM_SELECTORS).forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 16 || rect.height < 12) return;
    const x = Math.round(rect.left + scrollX);
    const y = Math.round(rect.top + scrollY);
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    const key = `${x},${y},${w},${h}`;
    if (seen.has(key)) return;
    seen.add(key);

    const isSkill = el.classList.contains('skill-tag');
    const isSpring = el.classList.contains('btn-primary');
    const isWall = el.classList.contains('project-card') || el.classList.contains('contact-form');
    if (isSkill) totalSkills += 1;

    platforms.push({
      x,
      y,
      w,
      h,
      kind: 'dom',
      el,
      isSkill,
      isSpring,
      isWall,
      fragile: levelConfig.fragile && isSkill,
      state: 'solid', // 'solid' | 'shaking' | 'broken'
      timer: 0,
    });
  });

  // Floor at the bottom near the footer
  const floorY = docHeight - 64;
  platforms.push({
    x: 16,
    y: floorY,
    w: Math.max(240, viewWidth - 32),
    h: 12,
    kind: 'floor',
    state: 'solid',
    timer: 0,
  });

  // Sort top-to-bottom to detect vertical gaps that exceed comfortable jump height
  const sorted = [...platforms].sort((a, b) => a.y - b.y);
  const steppingStones = [];

  for (let i = 0; i < sorted.length - 1; i += 1) {
    const upper = sorted[i];
    const lower = sorted[i + 1];
    const gap = lower.y - upper.y;
    if (gap > MAX_SAFE_GAP) {
      const steps = Math.ceil(gap / 105) - 1;
      for (let s = 1; s <= steps; s += 1) {
        const t = s / (steps + 1);
        const stoneY = Math.round(upper.y + gap * t);
        const stoneW = Math.min(92, Math.max(64, viewWidth * 0.16));
        const upperMid = upper.x + upper.w / 2;
        const lowerMid = lower.x + lower.w / 2;
        const center = upperMid + (lowerMid - upperMid) * t + (s % 2 === 0 ? 36 : -36);
        const stoneX = Math.round(Math.max(24, Math.min(viewWidth - stoneW - 24, center - stoneW / 2)));
        const stone = {
          x: stoneX,
          baseX: stoneX,
          y: stoneY,
          w: stoneW,
          h: 6,
          kind: 'stone',
          fragile: levelConfig.fragile,
          dodgeDir: levelConfig.dodgingStones && s % 2 === 1 ? (stoneX > viewWidth / 2 ? -1 : 1) : 0,
          dodged: false,
          state: 'solid',
          timer: 0,
        };
        platforms.push(stone);
        steppingStones.push(stone);
      }
    }
  }

  // Climbable rail along .experience-list left border
  let rail = null;
  const expList = document.querySelector('.experience-list');
  if (expList) {
    const r = expList.getBoundingClientRect();
    rail = {
      x: Math.round(r.left + scrollX),
      top: Math.round(r.top + scrollY),
      bottom: Math.round(r.bottom + scrollY),
    };
  }

  // Summit target: top of .hero-title (or y = 140 fallback)
  const heroTitle = document.querySelector('.hero-title');
  const summitY = heroTitle
    ? Math.max(120, Math.round(heroTitle.getBoundingClientRect().top + scrollY + 8))
    : 140;

  // Section checkpoints (bottom-to-top order)
  const checkpoints = [{ x: Math.round(viewWidth / 2 - PLAYER_W / 2), y: floorY - PLAYER_H, label: 'START' }];
  ['experience', 'projects', 'about'].forEach((id) => {
    const sec = document.getElementById(id);
    if (sec) {
      const r = sec.getBoundingClientRect();
      checkpoints.push({
        x: Math.round(viewWidth / 2 - PLAYER_W / 2),
        y: Math.round(r.bottom + scrollY - 80),
        triggerY: Math.round(r.bottom + scrollY - 120),
        label: id.toUpperCase(),
      });
    }
  });

  // Popup Spikes on selected .project-card & .experience-item tops (Level 3+)
  const spikes = [];
  if (levelConfig.spikes) {
    document.querySelectorAll('.project-card, .experience-item').forEach((el, idx) => {
      if (idx % 2 === 1) return;
      const r = el.getBoundingClientRect();
      if (r.width < 120) return;
      const spikeW = 28;
      const spikeX = Math.round(r.left + scrollX + r.width * (idx % 4 === 0 ? 0.65 : 0.25));
      const spikeY = Math.round(r.top + scrollY);
      spikes.push({
        x: spikeX,
        y: spikeY,
        w: spikeW,
        h: 10,
        status: 'hidden', // 'hidden' | 'telegraph' | 'active'
        timer: 0,
      });
    });
  }

  // Patrolling [404] Drones (Level 5)
  const drones = [];
  if (levelConfig.drones) {
    ['projects', 'experience'].forEach((id, idx) => {
      const sec = document.getElementById(id);
      if (!sec) return;
      const r = sec.getBoundingClientRect();
      const y = Math.round(r.top + scrollY + r.height * 0.48);
      drones.push({
        x: Math.round(viewWidth * (idx === 0 ? 0.25 : 0.7)),
        y,
        w: 28,
        h: 14,
        vx: idx === 0 ? 115 : -130,
        minX: 24,
        maxX: Math.max(120, viewWidth - 52),
      });
    });
  }

  // Inverted control zone (Level 4: inside #projects)
  let invertRange = null;
  if (levelConfig.invertZone) {
    const proj = document.getElementById('projects');
    if (proj) {
      const r = proj.getBoundingClientRect();
      invertRange = {
        top: Math.round(r.top + scrollY),
        bottom: Math.round(r.bottom + scrollY),
      };
    }
  }

  return {
    platforms,
    steppingStones,
    rail,
    summitY,
    floorY,
    docHeight,
    viewWidth,
    totalSkills,
    checkpoints,
    spikes,
    drones,
    invertRange,
  };
}

export default function ClimberGame({ active, onExit }) {
  const [levelIndex, setLevelIndex] = useState(0);
  const [hud, setHud] = useState({
    altitude: 0,
    elapsed: 0,
    deaths: 0,
    won: false,
    allCleared: false,
    inverted: false,
    trollMsg: '',
    skills: 0,
    totalSkills: 0,
    chain: 0,
    perfect: false,
    pb: null,
    pbLabel: '',
  });
  const [stones, setStones] = useState([]);
  const [spikes, setSpikes] = useState([]);
  const [drones, setDrones] = useState([]);
  const [summitY, setSummitY] = useState(140);
  const [runId, setRunId] = useState(0);

  const currentLevel = LEVELS[levelIndex] || LEVELS[0];

  const playerRef = useRef(null);
  const webLineRef = useRef(null);
  const webAccentRef = useRef(null);
  const springRef = useRef(null);
  const stoneRefs = useRef([]);
  const spikeRefs = useRef([]);
  const droneRefs = useRef([]);
  const particleRefs = useRef([]);
  const inputRef = useRef({ left: false, right: false, up: false });
  const jumpQueuedRef = useRef(false);
  const geometryRef = useRef(null);
  const deathsRef = useRef(0);

  const triggerJump = useCallback(() => {
    jumpQueuedRef.current = true;
  }, []);

  const restartRun = useCallback(() => {
    setRunId((id) => id + 1);
  }, []);

  const nextLevel = useCallback(() => {
    setLevelIndex((idx) => (idx + 1 < LEVELS.length ? idx + 1 : 0));
    setRunId((id) => id + 1);
  }, []);

  useEffect(() => {
    if (!active) return undefined;

    const levelConfig = LEVELS[levelIndex] || LEVELS[0];
    const prevScrollBehavior = document.documentElement.style.scrollBehavior;
    document.documentElement.style.scrollBehavior = 'auto';

    const geo = buildLevelGeometry(levelConfig);
    geometryRef.current = geo;
    let lastWidth = geo.viewWidth;
    const initialPb = readStoredPB();

    const collectedSkills = new Set();
    const flashTimers = new Map();
    const particles = Array.from({ length: PARTICLE_COUNT }, () => ({
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 0.85,
    }));

    const flashElement = (el) => {
      if (!el) return;
      el.classList.add('climber-landed');
      const existingTimer = flashTimers.get(el);
      if (existingTimer) window.clearTimeout(existingTimer);
      const timer = window.setTimeout(() => {
        el.classList.remove('climber-landed');
        flashTimers.delete(el);
      }, 320);
      flashTimers.set(el, timer);
    };

    const spawnBurst = (cx, cy, count = PARTICLE_COUNT) => {
      for (let idx = 0; idx < count; idx += 1) {
        const pt = particles[idx];
        const angle = (idx / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
        const speed = 95 + Math.random() * 190;
        pt.x = cx;
        pt.y = cy;
        pt.vx = Math.cos(angle) * speed;
        pt.vy = Math.sin(angle) * speed - 90;
        pt.life = 0.65 + Math.random() * 0.35;
        pt.maxLife = pt.life;
      }
    };

    const state = {
      x: geo.checkpoints[0].x,
      y: geo.checkpoints[0].y,
      vx: 0,
      vy: 0,
      onGround: true,
      onRail: false,
      wallSide: 0,
      coyoteTimer: 0,
      jumpsLeft: 2,
      websLeft: 1,
      facing: 1,
      won: false,
      deadTimer: 0,
      checkpointIdx: 0,
      activeSummitY: geo.summitY,
      trollTriggered: false,
      trollMsgTimer: 0,
      trollMsg: '',
      startTime: performance.now(),
      lastFrame: performance.now(),
      lastHudUpdate: 0,
      webTimer: 0,
      webAnchorX: 0,
      webAnchorY: 0,
      springTimer: 0,
      senseTimer: 0,
      runPhase: 0,
      chain: 0,
      lastPlatform: null,
      hasLeftFloor: false,
      touchedFloorAgain: false,
    };

    const killPlayer = (reason) => {
      if (state.deadTimer > 0 || state.won) return;
      deathsRef.current += 1;
      state.deadTimer = 0.24;
      state.vx = 0;
      state.vy = 0;
      state.trollMsg = reason;
      state.trollMsgTimer = 1.1;
      spawnBurst(state.x + PLAYER_W / 2, state.y + PLAYER_H / 2, 10);
    };

    const shootWebTo = (anchorX, anchorY) => {
      const centerX = state.x + PLAYER_W / 2;
      const centerY = state.y + 8;
      const dx = anchorX - centerX;
      const dy = anchorY - centerY;
      const dist = Math.hypot(dx, dy);
      const scale = dist > MAX_WEB_RANGE ? MAX_WEB_RANGE / dist : 1;

      state.webAnchorX = Math.max(12, Math.min((geometryRef.current?.viewWidth || 400) - 12, centerX + dx * scale));
      state.webAnchorY = Math.max(20, centerY + dy * scale);
      state.webTimer = 0.24;
      state.onGround = false;
      state.wallSide = 0;

      const pullX = state.webAnchorX - centerX;
      state.facing = pullX >= 0 ? 1 : -1;
      state.vx = Math.max(-300, Math.min(300, pullX * 1.8));
      state.vy = state.webAnchorY < state.y ? -550 : -380;
    };

    window.scrollTo({
      top: Math.max(0, state.y - window.innerHeight * 0.65),
      behavior: 'auto',
    });

    const syncFrameId = window.requestAnimationFrame(() => {
      setStones(geo.steppingStones);
      setSpikes(geo.spikes);
      setDrones(geo.drones);
      setSummitY(geo.summitY);
      setHud({
        altitude: 0,
        elapsed: 0,
        deaths: deathsRef.current,
        won: false,
        allCleared: false,
        inverted: false,
        trollMsg: '',
        skills: 0,
        totalSkills: geo.totalSkills,
        chain: 0,
        perfect: false,
        pb: initialPb,
        pbLabel: initialPb ? `PB ${initialPb.toFixed(1)}s` : '',
      });
    });

    const onResize = () => {
      const currentWidth = document.documentElement.clientWidth;
      if (Math.abs(currentWidth - lastWidth) < 2) return;
      lastWidth = currentWidth;
      const updated = buildLevelGeometry(levelConfig);
      geometryRef.current = updated;
      setStones(updated.steppingStones);
      setSpikes(updated.spikes);
      setDrones(updated.drones);
      setSummitY(updated.summitY);
      state.activeSummitY = updated.summitY;
      state.x = Math.max(8, Math.min(updated.viewWidth - PLAYER_W - 8, state.x));
    };

    const onPointerDownWorld = (e) => {
      if (state.won || state.deadTimer > 0) return;
      if (e.target instanceof Element && e.target.closest('.climber-hud, .system-status-btn')) {
        return;
      }
      if (state.websLeft <= 0) return;

      const targetX = e.clientX + window.scrollX;
      const targetY = e.clientY + window.scrollY;
      if (targetY < state.y + PLAYER_H + 24) {
        state.websLeft -= 1;
        shootWebTo(targetX, targetY);
      }
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onExit();
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        inputRef.current.left = true;
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        inputRef.current.right = true;
      } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W' || e.key === ' ') {
        e.preventDefault();
        if (!e.repeat) jumpQueuedRef.current = true;
        inputRef.current.up = true;
      }
    };

    const onKeyUp = (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        inputRef.current.left = false;
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        inputRef.current.right = false;
      } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W' || e.key === ' ') {
        inputRef.current.up = false;
      }
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('pointerdown', onPointerDownWorld);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    let frameId;
    const tick = (now) => {
      const dt = Math.min(0.033, (now - state.lastFrame) / 1000);
      state.lastFrame = now;

      const currentGeo = geometryRef.current;

      // Update fragile platforms (shake -> break -> respawn)
      if (currentGeo) {
        currentGeo.platforms.forEach((p, idx) => {
          if (!p.fragile) return;
          if (p.state === 'shaking') {
            p.timer -= dt;
            if (p.timer <= 0) {
              p.state = 'broken';
              p.timer = 2.0;
              if (p.el) p.el.classList.add('climber-fragile-broken');
            }
          } else if (p.state === 'broken') {
            p.timer -= dt;
            if (p.timer <= 0) {
              p.state = 'solid';
              if (p.el) p.el.classList.remove('climber-fragile-broken');
            }
          }
          if (p.kind === 'stone') {
            const stoneIdx = currentGeo.steppingStones.indexOf(p);
            const stoneEl = stoneRefs.current[stoneIdx];
            if (stoneEl) {
              stoneEl.dataset.state = p.state;
              stoneEl.style.left = `${p.x}px`;
            }
          }
          void idx;
        });
      }

      if (state.deadTimer > 0 && currentGeo) {
        state.deadTimer = Math.max(0, state.deadTimer - dt);
        if (state.deadTimer === 0) {
          const cp = currentGeo.checkpoints[state.checkpointIdx] || currentGeo.checkpoints[0];
          state.x = cp.x;
          state.y = cp.y;
          state.vx = 0;
          state.vy = 0;
          state.onGround = true;
          state.jumpsLeft = 2;
          state.websLeft = 1;
        }
      } else if (!state.won && currentGeo) {
        const isInverted =
          currentGeo.invertRange &&
          state.y >= currentGeo.invertRange.top &&
          state.y <= currentGeo.invertRange.bottom;

        const rawLeft = inputRef.current.left;
        const rawRight = inputRef.current.right;
        const left = isInverted ? rawRight : rawLeft;
        const right = isInverted ? rawLeft : rawRight;
        const up = inputRef.current.up;

        // Horizontal movement
        let targetVx = 0;
        if (left) {
          targetVx -= MOVE_SPEED;
          state.facing = -1;
        }
        if (right) {
          targetVx += MOVE_SPEED;
          state.facing = 1;
        }
        state.vx += (targetVx - state.vx) * Math.min(1, dt * 16);

        // Climbable .experience-list rail
        const rail = currentGeo.rail;
        const nearRail =
          rail &&
          Math.abs(state.x + PLAYER_W / 2 - rail.x) < 18 &&
          state.y + PLAYER_H >= rail.top &&
          state.y <= rail.bottom;

        if (nearRail && up) {
          state.onRail = true;
          state.vy = -210;
          state.jumpsLeft = 2;
          state.websLeft = 1;
        } else {
          state.onRail = false;
        }

        // Coyote time & jump / web-zip handling
        if (state.onGround) {
          state.coyoteTimer = 0.1;
          state.jumpsLeft = 2;
          state.websLeft = 1;
        } else {
          state.coyoteTimer = Math.max(0, state.coyoteTimer - dt);
        }

        if (jumpQueuedRef.current) {
          jumpQueuedRef.current = false;
          if (state.wallSide !== 0 && !state.onGround) {
            state.vy = JUMP_VELOCITY * 0.96;
            state.vx = -state.wallSide * 250;
            state.facing = -state.wallSide;
            state.wallSide = 0;
            state.jumpsLeft = 1;
            state.websLeft = 1;
          } else if (state.coyoteTimer > 0) {
            state.vy = JUMP_VELOCITY;
            state.onGround = false;
            state.coyoteTimer = 0;
            state.jumpsLeft = 1;
          } else if (state.jumpsLeft > 0) {
            const centerX = state.x + PLAYER_W / 2;
            let bestTarget = null;
            let bestScore = Infinity;
            for (let i = 0; i < currentGeo.platforms.length; i += 1) {
              const p = currentGeo.platforms[i];
              if (p.state === 'broken') continue;
              const bottomY = p.y + p.h;
              const dy = state.y - bottomY;
              if (dy > 8 && dy < MAX_WEB_RANGE) {
                const clampedX = Math.max(p.x + 8, Math.min(p.x + p.w - 8, centerX));
                const dx = Math.abs(clampedX - centerX);
                if (dx < 180) {
                  const score = dy + dx * 0.85;
                  if (score < bestScore) {
                    bestScore = score;
                    bestTarget = { x: clampedX, y: p.y + Math.min(p.h, 12) };
                  }
                }
              }
            }

            const anchorX = bestTarget
              ? bestTarget.x
              : Math.max(16, Math.min(currentGeo.viewWidth - 16, centerX + state.facing * 26));
            const anchorY = bestTarget ? bestTarget.y : Math.max(20, state.y - 160);
            shootWebTo(anchorX, anchorY);
            state.vy = DOUBLE_JUMP_VELOCITY;
            state.jumpsLeft -= 1;
            state.websLeft = Math.max(0, state.websLeft - 1);
          }
        }

        // Gravity
        if (!state.onRail) {
          state.vy = Math.min(MAX_FALL_SPEED, state.vy + GRAVITY * dt);
        }

        const wasOnGround = state.onGround;
        const prevBottom = state.y + PLAYER_H;
        const prevLeft = state.x;
        const prevRight = state.x + PLAYER_W;
        state.x += state.vx * dt;
        state.y += state.vy * dt;

        if (state.y < currentGeo.floorY - PLAYER_H - 40) {
          state.hasLeftFloor = true;
        }

        // Clamp horizontal bounds
        if (state.x < 8) {
          state.x = 8;
          state.vx = 0;
        } else if (state.x > currentGeo.viewWidth - PLAYER_W - 8) {
          state.x = currentGeo.viewWidth - PLAYER_W - 8;
          state.vx = 0;
        }

        // Dodging stones (Level 3 / 5)
        currentGeo.steppingStones.forEach((stone) => {
          if (!stone.dodgeDir || stone.dodged) return;
          const dy = Math.abs(state.y - stone.y);
          const dx = Math.abs(state.x + PLAYER_W / 2 - (stone.x + stone.w / 2));
          if (dy < 85 && dx < 75 && state.vy < 0) {
            stone.dodged = true;
            stone.x = Math.max(18, Math.min(currentGeo.viewWidth - stone.w - 18, stone.baseX + stone.dodgeDir * 58));
          }
        });

        // Wall-cling check on .project-card / .contact-form side edges
        state.wallSide = 0;
        if (!state.onGround && !state.onRail && state.vy > -40) {
          for (let i = 0; i < currentGeo.platforms.length; i += 1) {
            const p = currentGeo.platforms[i];
            if (!p.isWall || p.state === 'broken') continue;
            const overlapsY = state.y + PLAYER_H > p.y + 6 && state.y < p.y + p.h - 4;
            if (!overlapsY) continue;

            if (prevRight <= p.x + 5 && state.x + PLAYER_W >= p.x - 2 && (right || state.vx >= 0)) {
              state.x = p.x - PLAYER_W;
              state.vx = 0;
              state.vy = Math.min(state.vy, WALL_SLIDE_SPEED);
              state.wallSide = 1;
              state.facing = 1;
              state.jumpsLeft = Math.max(state.jumpsLeft, 1);
              state.websLeft = 1;
              flashElement(p.el);
              break;
            }
            if (prevLeft >= p.x + p.w - 5 && state.x <= p.x + p.w + 2 && (left || state.vx <= 0)) {
              state.x = p.x + p.w;
              state.vx = 0;
              state.vy = Math.min(state.vy, WALL_SLIDE_SPEED);
              state.wallSide = -1;
              state.facing = -1;
              state.jumpsLeft = Math.max(state.jumpsLeft, 1);
              state.websLeft = 1;
              flashElement(p.el);
              break;
            }
          }
        }

        // One-way platform landing
        state.onGround = false;
        let landedPlatform = null;
        if (state.vy >= 0) {
          const newBottom = state.y + PLAYER_H;
          for (let i = 0; i < currentGeo.platforms.length; i += 1) {
            const p = currentGeo.platforms[i];
            if (p.state === 'broken') continue;
            const overlapsX = state.x + PLAYER_W - 2 > p.x && state.x + 2 < p.x + p.w;
            if (overlapsX && prevBottom <= p.y + 6 && newBottom >= p.y) {
              state.y = p.y - PLAYER_H;
              landedPlatform = p;

              if (p.fragile && p.state === 'solid') {
                p.state = 'shaking';
                p.timer = 0.32;
              }

              if (p.kind === 'floor') {
                if (state.hasLeftFloor) {
                  state.touchedFloorAgain = true;
                  state.chain = 0;
                }
              } else if (p !== state.lastPlatform) {
                state.chain += 1;
                state.lastPlatform = p;
              }

              if (p.el) {
                if (!wasOnGround) flashElement(p.el);
                if (p.isSkill && !collectedSkills.has(p.el)) {
                  collectedSkills.add(p.el);
                  p.el.classList.add('climber-skill-collected');
                }
              }

              if (p.isSpring) {
                state.vy = SPRING_VELOCITY;
                state.onGround = false;
                state.jumpsLeft = 1;
                state.websLeft = 1;
                state.springTimer = 0.34;
                if (springRef.current) {
                  springRef.current.style.transform = `translate3d(${state.x - 11}px, ${p.y - 14}px, 0) scale(1)`;
                  springRef.current.style.opacity = '1';
                }
              } else {
                state.vy = 0;
                state.onGround = true;
              }
              break;
            }
          }
        }

        // Safety floor clamp
        if (state.y > currentGeo.floorY - PLAYER_H) {
          state.y = currentGeo.floorY - PLAYER_H;
          state.vy = 0;
          state.onGround = true;
          if (state.hasLeftFloor) {
            state.touchedFloorAgain = true;
            state.chain = 0;
          }
        }

        // Update checkpoints
        currentGeo.checkpoints.forEach((cp, idx) => {
          if (idx > state.checkpointIdx && cp.triggerY && state.y <= cp.triggerY) {
            state.checkpointIdx = idx;
            state.trollMsg = `CHECKPOINT // ${cp.label}`;
            state.trollMsgTimer = 1.2;
          }
        });

        // Popup Spikes update & collision
        currentGeo.spikes.forEach((sp, idx) => {
          const dist = Math.hypot(state.x + PLAYER_W / 2 - (sp.x + sp.w / 2), state.y + PLAYER_H - sp.y);
          if (sp.status === 'hidden' && dist < 110) {
            sp.status = 'telegraph';
            sp.timer = 0.16;
          } else if (sp.status === 'telegraph') {
            sp.timer -= dt;
            if (sp.timer <= 0) sp.status = 'active';
          }

          const spEl = spikeRefs.current[idx];
          if (spEl) spEl.dataset.status = sp.status;

          if (sp.status === 'active') {
            const hitX = state.x + PLAYER_W - 3 > sp.x && state.x + 3 < sp.x + sp.w;
            const hitY = state.y + PLAYER_H > sp.y - 7 && state.y < sp.y + 4;
            if (hitX && hitY) killPlayer('SPIKED!');
          }
        });

        // Patrolling [404] Drones update & collision (Level 5)
        currentGeo.drones.forEach((dr, idx) => {
          dr.x += dr.vx * dt;
          if (dr.x <= dr.minX) {
            dr.x = dr.minX;
            dr.vx = Math.abs(dr.vx);
          } else if (dr.x >= dr.maxX) {
            dr.x = dr.maxX;
            dr.vx = -Math.abs(dr.vx);
          }
          const drEl = droneRefs.current[idx];
          if (drEl) drEl.style.transform = `translate3d(${dr.x.toFixed(1)}px, ${dr.y}px, 0)`;

          const hitX = state.x + PLAYER_W - 2 > dr.x && state.x + 2 < dr.x + dr.w;
          const hitY = state.y + PLAYER_H - 2 > dr.y && state.y + 2 < dr.y + dr.h;
          if (hitX && hitY) killPlayer('404 // HIT');
        });

        // Troll Summit (Level 4 / 5): moves up once when you get close!
        if (levelConfig.trollSummit && !state.trollTriggered && state.y <= state.activeSummitY + 26) {
          state.trollTriggered = true;
          state.activeSummitY = Math.max(76, state.activeSummitY - 68);
          setSummitY(state.activeSummitY);
          state.trollMsg = 'NICE TRY // MOVED SUMMIT';
          state.trollMsgTimer = 1.6;
        }

        // Spider-Sense trigger
        const totalClimb = Math.max(1, currentGeo.floorY - PLAYER_H - state.activeSummitY);
        const climbed = Math.max(0, currentGeo.floorY - PLAYER_H - state.y);
        const pct = Math.min(99, Math.round((climbed / totalClimb) * 100));

        const nearEdge =
          landedPlatform &&
          landedPlatform.isWall &&
          (state.x < landedPlatform.x + 10 || state.x + PLAYER_W > landedPlatform.x + landedPlatform.w - 10);

        if (nearEdge || pct >= 90 || isInverted) {
          state.senseTimer = 0.22;
        } else {
          state.senseTimer = Math.max(0, state.senseTimer - dt);
        }

        if (state.trollMsgTimer > 0) {
          state.trollMsgTimer = Math.max(0, state.trollMsgTimer - dt);
          if (state.trollMsgTimer === 0) state.trollMsg = '';
        }

        // Smooth camera follow
        const targetScroll = Math.max(
          0,
          Math.min(
            currentGeo.docHeight - window.innerHeight,
            state.y - window.innerHeight * 0.45
          )
        );
        const currentScroll = window.scrollY;
        if (Math.abs(targetScroll - currentScroll) > 1) {
          window.scrollTo(0, currentScroll + (targetScroll - currentScroll) * Math.min(1, dt * 8));
        }

        // Check summit win condition
        if (state.y <= state.activeSummitY) {
          state.won = true;
          state.y = state.activeSummitY;
          state.vx = 0;
          state.vy = 0;
          spawnBurst(state.x + PLAYER_W / 2, state.y + PLAYER_H / 2, PARTICLE_COUNT);

          const finalTime = (now - state.startTime) / 1000;
          let nextPb = initialPb;
          let pbLabel = '';

          if (levelConfig.id === 1) {
            if (initialPb === null) {
              nextPb = finalTime;
              pbLabel = 'FIRST RECORD';
              writeStoredPB(finalTime);
            } else if (finalTime < initialPb) {
              const diff = (initialPb - finalTime).toFixed(1);
              nextPb = finalTime;
              pbLabel = `NEW BEST (-${diff}s)`;
              writeStoredPB(finalTime);
            } else {
              pbLabel = `PB ${initialPb.toFixed(1)}s`;
            }
          }

          setHud({
            altitude: 100,
            elapsed: finalTime,
            deaths: deathsRef.current,
            won: true,
            allCleared: levelIndex === LEVELS.length - 1,
            inverted: false,
            trollMsg: '',
            skills: collectedSkills.size,
            totalSkills: currentGeo.totalSkills,
            chain: state.chain,
            perfect: !state.touchedFloorAgain,
            pb: nextPb,
            pbLabel,
          });
        } else if (now - state.lastHudUpdate > 90) {
          state.lastHudUpdate = now;
          setHud({
            altitude: pct,
            elapsed: (now - state.startTime) / 1000,
            deaths: deathsRef.current,
            won: false,
            allCleared: false,
            inverted: Boolean(isInverted),
            trollMsg: state.trollMsg,
            skills: collectedSkills.size,
            totalSkills: currentGeo.totalSkills,
            chain: state.chain,
            perfect: false,
            pb: initialPb,
            pbLabel: initialPb && levelConfig.id === 1 ? `PB ${initialPb.toFixed(1)}s` : '',
          });
        }

        if (state.webTimer > 0) {
          state.webTimer = Math.max(0, state.webTimer - dt);
          const handX = state.x + (state.facing > 0 ? 13 : 3);
          const handY = state.y + 8;
          const opacity = Math.min(1, state.webTimer / 0.12);
          [webLineRef.current, webAccentRef.current].forEach((lineEl) => {
            if (!lineEl) return;
            lineEl.setAttribute('x1', handX.toFixed(1));
            lineEl.setAttribute('y1', handY.toFixed(1));
            lineEl.setAttribute('x2', state.webAnchorX.toFixed(1));
            lineEl.setAttribute('y2', state.webAnchorY.toFixed(1));
            lineEl.style.opacity = `${opacity}`;
          });
        } else {
          if (webLineRef.current) webLineRef.current.style.opacity = '0';
          if (webAccentRef.current) webAccentRef.current.style.opacity = '0';
        }

        if (state.springTimer > 0) {
          state.springTimer = Math.max(0, state.springTimer - dt);
          if (springRef.current) {
            const progress = 1 - state.springTimer / 0.34;
            springRef.current.style.opacity = `${Math.max(0, 1 - progress)}`;
            if (state.springTimer === 0) springRef.current.style.opacity = '0';
          }
        }
      }

      // Animate burst particles
      particles.forEach((pt, idx) => {
        const el = particleRefs.current[idx];
        if (!el) return;
        if (pt.life > 0) {
          pt.life = Math.max(0, pt.life - dt);
          pt.vy += 420 * dt;
          pt.x += pt.vx * dt;
          pt.y += pt.vy * dt;
          el.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px, 0)`;
          el.style.opacity = `${(pt.life / pt.maxLife).toFixed(2)}`;
        } else {
          el.style.opacity = '0';
        }
      });

      // Update Spider-Man pose & transform
      if (playerRef.current) {
        let pose = 'idle';
        if (state.won) {
          pose = 'perch';
        } else if (state.webTimer > 0) {
          pose = 'web';
        } else if (state.wallSide !== 0) {
          pose = 'cling';
        } else if (state.onGround && Math.abs(state.vx) > 25) {
          state.runPhase += dt * 14;
          pose = Math.floor(state.runPhase) % 2 === 0 ? 'run1' : 'run2';
        }

        playerRef.current.dataset.pose = pose;
        playerRef.current.dataset.sense = state.senseTimer > 0 && !state.won ? 'true' : 'false';
        playerRef.current.style.opacity = state.deadTimer > 0 ? '0' : '1';

        const scaleX = state.facing;
        const scaleY = !state.onGround && state.vy < -80 ? 1.1 : 1;
        playerRef.current.style.transform = `translate3d(${state.x.toFixed(1)}px, ${state.y.toFixed(1)}px, 0) scaleX(${scaleX}) scaleY(${scaleY})`;
      }

      frameId = window.requestAnimationFrame(tick);
    };

    frameId = window.requestAnimationFrame(tick);

    return () => {
      document.documentElement.style.scrollBehavior = prevScrollBehavior;
      window.cancelAnimationFrame(syncFrameId);
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointerdown', onPointerDownWorld);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      flashTimers.forEach((timer, el) => {
        window.clearTimeout(timer);
        el.classList.remove('climber-landed');
      });
      flashTimers.clear();
      document
        .querySelectorAll('.climber-fragile-broken')
        .forEach((el) => el.classList.remove('climber-fragile-broken'));
      collectedSkills.forEach((el) => el.classList.remove('climber-skill-collected'));
      collectedSkills.clear();
      inputRef.current = { left: false, right: false, up: false };
      jumpQueuedRef.current = false;
    };
  }, [active, levelIndex, runId, onExit]);

  if (!active) return null;

  const setDir = (dir, pressed) => (e) => {
    e.preventDefault();
    if (pressed) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    inputRef.current[dir] = pressed;
  };

  const fullStackCollected = hud.totalSkills > 0 && hud.skills === hud.totalSkills;

  return (
    <>
      <div className="climber-world" aria-hidden="true">
        <div className="climber-summit-line" style={{ top: `${summitY}px` }}>
          <span>SUMMIT // {currentLevel.name}</span>
        </div>

        {stones.map((stone, idx) => (
          <div
            key={`${stone.y}-${idx}`}
            ref={(el) => {
              stoneRefs.current[idx] = el;
            }}
            className="climber-stone"
            data-state="solid"
            style={{ left: `${stone.x}px`, top: `${stone.y}px`, width: `${stone.w}px` }}
          />
        ))}

        {spikes.map((sp, idx) => (
          <div
            key={`spike-${sp.x}-${sp.y}-${idx}`}
            ref={(el) => {
              spikeRefs.current[idx] = el;
            }}
            className="climber-spike"
            data-status="hidden"
            style={{ left: `${sp.x}px`, top: `${sp.y - 10}px`, width: `${sp.w}px` }}
          />
        ))}

        {drones.map((dr, idx) => (
          <div
            key={`drone-${idx}`}
            ref={(el) => {
              droneRefs.current[idx] = el;
            }}
            className="climber-drone"
          >
            404
          </div>
        ))}

        <svg className="climber-web-layer" aria-hidden="true">
          <line ref={webLineRef} className="climber-web-line" x1="0" y1="0" x2="0" y2="0" />
          <line ref={webAccentRef} className="climber-web-accent" x1="0" y1="0" x2="0" y2="0" />
        </svg>
        <div ref={springRef} className="climber-spring-ripple" />

        {Array.from({ length: PARTICLE_COUNT }, (_, idx) => (
          <div
            key={idx}
            ref={(el) => {
              particleRefs.current[idx] = el;
            }}
            className={`climber-particle ${idx % 2 === 0 ? 'is-red' : 'is-white'}`}
          />
        ))}

        <div ref={playerRef} className="climber-sprite" data-pose="idle" data-sense="false">
          <svg
            width={PLAYER_W}
            height={PLAYER_H}
            viewBox="0 0 16 20"
            fill="none"
            shapeRendering="crispEdges"
          >
            <g className="spidey-sense">
              <rect x="0" y="1" width="2" height="1" fill="#e1262f" />
              <rect x="1" y="2" width="1" height="1" fill="#e1262f" />
              <rect x="0" y="3" width="2" height="1" fill="#e1262f" />
              <rect x="14" y="1" width="2" height="1" fill="#e1262f" />
              <rect x="14" y="2" width="1" height="1" fill="#e1262f" />
              <rect x="14" y="3" width="2" height="1" fill="#e1262f" />
            </g>

            <rect x="4" y="1" width="8" height="7" fill="#e1262f" />
            <rect x="3" y="2" width="1" height="5" fill="#111111" />
            <rect x="12" y="2" width="1" height="5" fill="#111111" />
            <rect x="5" y="0" width="6" height="1" fill="#111111" />
            <rect x="5" y="3" width="2" height="2" fill="#ffffff" />
            <rect x="6" y="4" width="2" height="1" fill="#ffffff" />
            <rect x="10" y="3" width="2" height="2" fill="#ffffff" />
            <rect x="9" y="4" width="2" height="1" fill="#ffffff" />

            <g className="pose pose-idle">
              <rect x="4" y="8" width="8" height="6" fill="#e1262f" />
              <rect x="3" y="8" width="1" height="5" fill="#111111" />
              <rect x="12" y="8" width="1" height="5" fill="#111111" />
              <rect x="7" y="9" width="2" height="3" fill="#111111" />
              <rect x="4" y="12" width="8" height="2" fill="#111111" />
              <rect x="2" y="9" width="1" height="3" fill="#e1262f" />
              <rect x="13" y="9" width="1" height="3" fill="#e1262f" />
              <rect x="4" y="14" width="3" height="3" fill="#111111" />
              <rect x="9" y="14" width="3" height="3" fill="#111111" />
              <rect x="4" y="17" width="3" height="3" fill="#e1262f" />
              <rect x="9" y="17" width="3" height="3" fill="#e1262f" />
            </g>

            <g className="pose pose-run1">
              <rect x="4" y="8" width="8" height="6" fill="#e1262f" />
              <rect x="3" y="8" width="1" height="4" fill="#111111" />
              <rect x="12" y="8" width="1" height="4" fill="#111111" />
              <rect x="7" y="9" width="2" height="3" fill="#111111" />
              <rect x="4" y="12" width="8" height="2" fill="#111111" />
              <rect x="1" y="8" width="2" height="2" fill="#e1262f" />
              <rect x="13" y="11" width="2" height="2" fill="#e1262f" />
              <rect x="3" y="14" width="3" height="3" fill="#111111" />
              <rect x="10" y="14" width="3" height="2" fill="#111111" />
              <rect x="2" y="17" width="3" height="3" fill="#e1262f" />
              <rect x="11" y="16" width="3" height="3" fill="#e1262f" />
            </g>

            <g className="pose pose-run2">
              <rect x="4" y="8" width="8" height="6" fill="#e1262f" />
              <rect x="3" y="8" width="1" height="4" fill="#111111" />
              <rect x="12" y="8" width="1" height="4" fill="#111111" />
              <rect x="7" y="9" width="2" height="3" fill="#111111" />
              <rect x="4" y="12" width="8" height="2" fill="#111111" />
              <rect x="1" y="11" width="2" height="2" fill="#e1262f" />
              <rect x="13" y="8" width="2" height="2" fill="#e1262f" />
              <rect x="5" y="14" width="3" height="3" fill="#111111" />
              <rect x="8" y="14" width="3" height="3" fill="#111111" />
              <rect x="5" y="17" width="3" height="3" fill="#e1262f" />
              <rect x="9" y="17" width="3" height="3" fill="#e1262f" />
            </g>

            <g className="pose pose-web">
              <rect x="4" y="8" width="8" height="6" fill="#e1262f" />
              <rect x="7" y="9" width="2" height="3" fill="#111111" />
              <rect x="4" y="12" width="8" height="2" fill="#111111" />
              <rect x="12" y="5" width="3" height="3" fill="#e1262f" />
              <rect x="2" y="10" width="2" height="2" fill="#e1262f" />
              <rect x="4" y="14" width="3" height="2" fill="#111111" />
              <rect x="9" y="14" width="3" height="3" fill="#111111" />
              <rect x="3" y="16" width="3" height="3" fill="#e1262f" />
              <rect x="9" y="17" width="3" height="3" fill="#e1262f" />
            </g>

            <g className="pose pose-cling">
              <rect x="5" y="8" width="7" height="6" fill="#e1262f" />
              <rect x="8" y="9" width="2" height="3" fill="#111111" />
              <rect x="5" y="12" width="7" height="2" fill="#111111" />
              <rect x="12" y="6" width="3" height="2" fill="#e1262f" />
              <rect x="12" y="11" width="3" height="2" fill="#e1262f" />
              <rect x="4" y="14" width="3" height="3" fill="#111111" />
              <rect x="9" y="14" width="3" height="3" fill="#111111" />
              <rect x="4" y="17" width="3" height="3" fill="#e1262f" />
              <rect x="10" y="17" width="3" height="3" fill="#e1262f" />
            </g>

            <g className="pose pose-perch">
              <rect x="3" y="8" width="10" height="5" fill="#e1262f" />
              <rect x="7" y="9" width="2" height="2" fill="#111111" />
              <rect x="3" y="11" width="10" height="2" fill="#111111" />
              <rect x="2" y="12" width="2" height="4" fill="#e1262f" />
              <rect x="12" y="12" width="2" height="4" fill="#e1262f" />
              <rect x="3" y="13" width="4" height="4" fill="#111111" />
              <rect x="9" y="13" width="4" height="4" fill="#111111" />
              <rect x="2" y="17" width="4" height="3" fill="#e1262f" />
              <rect x="10" y="17" width="4" height="3" fill="#e1262f" />
            </g>
          </svg>
        </div>
      </div>

      <div className="climber-hud" role="region" aria-label="Climber mini-game controls">
        <div className="climber-hud-info">
          <span className="climber-hud-title">
            {hud.allCleared
              ? 'ALL LEVELS CLEARED'
              : hud.won
                ? `CLEARED // LVL 0${currentLevel.id}`
                : currentLevel.name}
          </span>
          <span className="climber-hud-stat">ALT {String(hud.altitude).padStart(2, '0')}%</span>
          <span className="climber-hud-stat">DEATHS {String(hud.deaths).padStart(2, '0')}</span>
          <span className="climber-hud-stat">
            SKILLS {String(hud.skills).padStart(2, '0')}/{String(hud.totalSkills).padStart(2, '0')}
          </span>
          <span className="climber-hud-stat">{hud.elapsed.toFixed(1)}s</span>
          {hud.inverted && !hud.won ? (
            <span className="climber-hud-stat is-record">INVERTED!</span>
          ) : null}
          {hud.trollMsg && !hud.won ? (
            <span className="climber-hud-stat is-record">{hud.trollMsg}</span>
          ) : null}
          {!hud.won && !hud.inverted && !hud.trollMsg && hud.chain >= 2 ? (
            <span className="climber-hud-stat is-record">CHAIN x{hud.chain}</span>
          ) : null}
          {hud.pbLabel ? (
            <span className={`climber-hud-stat ${hud.won && hud.pbLabel.startsWith('NEW') ? 'is-record' : ''}`}>
              {hud.pbLabel}
            </span>
          ) : null}
          {hud.won && hud.perfect ? (
            <span className="climber-hud-stat is-record">PERFECT</span>
          ) : null}
          {hud.won && fullStackCollected ? (
            <span className="climber-hud-stat is-record">100% STACK</span>
          ) : null}
          {hud.won ? (
            <>
              <button type="button" className="climber-hud-btn is-accent" onClick={nextLevel}>
                {hud.allCleared ? 'Play LVL 01' : 'Next Level →'}
              </button>
              <button type="button" className="climber-hud-btn" onClick={restartRun}>
                Replay
              </button>
            </>
          ) : null}
          <button type="button" className="climber-hud-btn" onClick={onExit}>
            Exit
          </button>
        </div>

        {!hud.won && (
          <div className="climber-touch-controls">
            <div className="climber-touch-pair">
              <button
                type="button"
                className="climber-touch-btn"
                aria-label="Move left"
                onPointerDown={setDir('left', true)}
                onPointerUp={setDir('left', false)}
                onPointerCancel={setDir('left', false)}
              >
                ◀
              </button>
              <button
                type="button"
                className="climber-touch-btn"
                aria-label="Move right"
                onPointerDown={setDir('right', true)}
                onPointerUp={setDir('right', false)}
                onPointerCancel={setDir('right', false)}
              >
                ▶
              </button>
            </div>
            <button
              type="button"
              className="climber-touch-btn is-jump"
              aria-label="Jump or web-zip"
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture?.(e.pointerId);
                inputRef.current.up = true;
                triggerJump();
              }}
              onPointerUp={setDir('up', false)}
              onPointerCancel={setDir('up', false)}
            >
              ▲ WEB / JUMP
            </button>
          </div>
        )}
      </div>
    </>
  );
}
