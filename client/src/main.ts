import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import {
  type BuiltCircuit,
  type CarTelemetry,
  FICTIONAL_TEAMS,
  FIXED_PHYSICS_DT,
  VEHICLE_SPECS,
  type VehicleClassId,
  VehicleController,
  buildCircuitFromGeoJson,
  projectOntoCircuit,
} from '@apex/shared';
import { RaceRadio } from './audio/raceRadio.js';
import { SoundEngine } from './audio/soundEngine.js';
import { InputManager } from './input/inputManager.js';
import { TouchControls } from './input/touchControls.js';
import { submitLapTime } from './net/leaderboardClient.js';
import { MultiplayerClient } from './net/multiplayerClient.js';
import { AiDriverManager } from './race/aiDriver.js';
import { ChampionshipManager } from './race/championshipManager.js';
import { PitManager } from './race/pitManager.js';
import { RaceManager, formatLapTime } from './race/raceManager.js';
import { ReplayRecorder } from './race/replayRecorder.js';
import { SafetyCarManager } from './race/safetyCarManager.js';
import { CameraController, type CameraMode } from './render/cameraController.js';
import { EffectsManager } from './render/effectsManager.js';
import { createPbrTextureSet } from './render/pbrTextures.js';
import { ProceduralCarMesh, type TireCompound } from './render/proceduralCarMesh.js';
import { SceneManager, type WeatherPreset } from './render/sceneManager.js';
import { TrackRenderer } from './render/trackRenderer.js';
import { DrivingHud } from './ui/drivingHud.js';
import { MainMenu, type RaceLaunchConfig } from './ui/mainMenu.js';

const SHOWROOM_POS = { x: 0, y: 0.65, z: 0 };

type AppMode = 'menu' | 'playing';

async function bootstrap(): Promise<void> {
  const loadingOverlay = document.getElementById('loading-overlay')!;
  const canvasRoot = document.getElementById('canvas-root')!;
  const menuRoot = document.getElementById('menu-root')!;
  const nametagLayer = document.getElementById('mp-nametag-layer')!;
  const hudRoot = document.getElementById('hud-root')!;
  const pauseRoot = document.getElementById('pause-root')!;
  const finishRoot = document.getElementById('finish-root')!;
  const replayBarRoot = document.getElementById('replay-bar-root')!;
  const touchRoot = document.getElementById('touch-controls-root')!;

  // 1. Initialize Rapier3D WASM physics engine
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_PHYSICS_DT;

  // 2. Three.js scene, PBR textures, effects, audio
  const sceneManager = new SceneManager(canvasRoot);
  sceneManager.renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
  const pbrTextures = createPbrTextureSet();
  const effectsManager = new EffectsManager(sceneManager.scene);
  const soundEngine = new SoundEngine();

  // 3. Player vehicle physics & ultra-detailed 2026 car mesh
  let activeTeam = FICTIONAL_TEAMS[0];
  let activeVehicleClass: VehicleClassId = 'af26';
  let activeTireCompound: TireCompound = 'soft';
  let vehicle = new VehicleController(world, {
    position: SHOWROOM_POS,
    yawRad: 0,
    spec: VEHICLE_SPECS[activeVehicleClass],
  });
  const carMesh = new ProceduralCarMesh(activeTeam, pbrTextures, activeVehicleClass);
  sceneManager.scene.add(carMesh.root);

  // Best-Lap Ghost Car (visible in Antrenman / Sıralama once a lap is set)
  const ghostMesh = new ProceduralCarMesh(activeTeam, pbrTextures, activeVehicleClass);
  ghostMesh.setGhostMode(true);
  ghostMesh.root.visible = false;
  sceneManager.scene.add(ghostMesh.root);

  const rebuildPlayerVehicle = (classId: VehicleClassId, position: { x: number; y: number; z: number }, yawRad: number): void => {
    if (vehicle.spec.id === classId) {
      vehicle.reset(position, yawRad);
      return;
    }
    world.removeRigidBody(vehicle.body);
    vehicle = new VehicleController(world, {
      position,
      yawRad,
      spec: VEHICLE_SPECS[classId],
    });
  };

  // 4. Cameras, AI rivals, Race manager, Replay recorder, Multiplayer client
  const cameraController = new CameraController();
  const aiManager = new AiDriverManager(sceneManager.scene, pbrTextures);
  const raceManager = new RaceManager();
  const pitManager = new PitManager();
  const safetyCarManager = new SafetyCarManager(sceneManager.scene);
  const champManager = new ChampionshipManager();
  const replayRecorder = new ReplayRecorder();
  const mpClient = new MultiplayerClient();
  let isChampRace = false;
  let lastChampAwarded = false;
  let finalLapRadioSaid = false;
  let lowTireRadioSaid = false;
  let damageRadioSaid = false;
  let aiCollisionCooldown = 0;
  const invPlayerQuat = new THREE.Quaternion();
  const localHitVec = new THREE.Vector3();

  const raceRadio = new RaceRadio((textTr) => {
    hud.showRadioCaption(textTr);
  });

  // Post-Race Replay state
  let inReplay = false;
  let replayPlaying = true;
  let replaySpeed = 1.0;
  let replayTimeSec = 0;
  let replayScrubbing = false;
  let replayPrevCamera: CameraMode = 'chase';
  let replayCameFromFinish = false;

  const fmtReplaySec = (s: number): string => {
    const safe = Math.max(0, s);
    const m = Math.floor(safe / 60);
    const sec = Math.floor(safe % 60);
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };

  let replayScrubberEl: HTMLInputElement | null = null;
  let replayTimeEl: HTMLElement | null = null;
  let replayPlayBtnEl: HTMLButtonElement | null = null;

  const exitReplay = (): void => {
    if (!inReplay) return;
    inReplay = false;
    replayBarRoot.classList.add('hidden');
    soundEngine.setActive(false);
    cameraController.setMode(replayPrevCamera);
    if (replayCameFromFinish && finishShown && activeCircuit) {
      const snap = raceManager.getLastSnapshot();
      if (snap) {
        mainMenu.showFinishSummary(
          activeCircuit.name,
          snap.standings,
          snap.bestLapTimeSec,
          snap.totalRaceTimeSec,
        );
      }
    } else if (paused) {
      hud.show();
      mainMenu.setPaused(
        true,
        activeCircuit ? `${activeCircuit.name} • ${activeTeam.name}` : 'APEX FORMULA 26',
        replayRecorder.getDuration() > 1,
      );
    } else {
      hud.show();
      inputManager.setInputBlocked(false);
    }
  };

  const renderReplayBar = (): void => {
    const startT = replayRecorder.getStartTime();
    const endT = replayRecorder.getEndTime();
    const dur = Math.max(0.1, endT - startT);
    const rel = Math.max(0, Math.min(dur, replayTimeSec - startT));
    const camMode = cameraController.getMode();

    replayBarRoot.innerHTML = `
      <div class="replay-top-row">
        <span class="replay-badge">● TEKRAR İZLE</span>
        <input type="range" class="replay-scrubber" id="replay-scrubber" min="0" max="${dur.toFixed(2)}" step="0.05" value="${rel.toFixed(2)}" />
        <span class="replay-time" id="replay-time">${fmtReplaySec(rel)} / ${fmtReplaySec(dur)}</span>
      </div>
      <div class="replay-controls-row">
        <div class="replay-btn-group">
          <button class="replay-btn active" id="replay-play-btn">${replayPlaying ? 'DURAKLAT' : 'OYNAT'}</button>
          ${[0.25, 0.5, 1, 2]
            .map(
              (spd) =>
                `<button class="replay-btn ${replaySpeed === spd ? 'active' : ''}" data-rspd="${spd}">${spd}×</button>`,
            )
            .join('')}
        </div>
        <div class="replay-btn-group">
          <button class="replay-btn ${camMode === 'tv' ? 'active' : ''}" data-rcam="tv">TV Yayını</button>
          <button class="replay-btn ${camMode === 'chase' ? 'active' : ''}" data-rcam="chase">Takip</button>
          <button class="replay-btn ${camMode === 'tcam' ? 'active' : ''}" data-rcam="tcam">T-Cam</button>
          <button class="replay-btn ${camMode === 'cockpit' ? 'active' : ''}" data-rcam="cockpit">Kokpit</button>
          <button class="replay-btn exit" id="replay-exit-btn">ÇIKIŞ</button>
        </div>
      </div>
    `;

    replayScrubberEl = replayBarRoot.querySelector('#replay-scrubber');
    replayTimeEl = replayBarRoot.querySelector('#replay-time');
    replayPlayBtnEl = replayBarRoot.querySelector('#replay-play-btn');

    replayPlayBtnEl?.addEventListener('click', () => {
      replayPlaying = !replayPlaying;
      if (replayPlayBtnEl) replayPlayBtnEl.textContent = replayPlaying ? 'DURAKLAT' : 'OYNAT';
    });

    replayScrubberEl?.addEventListener('input', () => {
      replayScrubbing = true;
      replayTimeSec = startT + parseFloat(replayScrubberEl!.value);
    });
    replayScrubberEl?.addEventListener('change', () => {
      replayScrubbing = false;
    });

    replayBarRoot.querySelectorAll<HTMLButtonElement>('[data-rspd]').forEach((b) => {
      b.addEventListener('click', () => {
        replaySpeed = parseFloat(b.dataset.rspd!);
        renderReplayBar();
      });
    });

    replayBarRoot.querySelectorAll<HTMLButtonElement>('[data-rcam]').forEach((b) => {
      b.addEventListener('click', () => {
        cameraController.setMode(b.dataset.rcam as CameraMode);
        renderReplayBar();
      });
    });

    replayBarRoot.querySelector('#replay-exit-btn')?.addEventListener('click', exitReplay);
  };

  const enterReplay = (fromFinish: boolean): void => {
    if (replayRecorder.getDuration() <= 1) return;
    inReplay = true;
    replayCameFromFinish = fromFinish;
    replayPlaying = true;
    replaySpeed = 1.0;
    replayTimeSec = replayRecorder.getStartTime();
    replayPrevCamera = cameraController.getMode();
    mainMenu.setPaused(false);
    mainMenu.hideFinishSummary();
    hud.hide();
    ghostMesh.root.visible = false;
    inputManager.setInputBlocked(true);
    touchControls.setVisible(false);
    soundEngine.setActive(false);
    cameraController.setMode('tv');
    replayBarRoot.classList.remove('hidden');
    renderReplayBar();
  };

  window.addEventListener('keydown', (ev) => {
    if (!inReplay) return;
    if (ev.code === 'Space') {
      ev.preventDefault();
      replayPlaying = !replayPlaying;
      if (replayPlayBtnEl) replayPlayBtnEl.textContent = replayPlaying ? 'DURAKLAT' : 'OYNAT';
    } else if (ev.code === 'Escape') {
      ev.preventDefault();
      exitReplay();
    }
  });

  interface RemoteCarVisual {
    mesh: ProceduralCarMesh;
    labelEl: HTMLElement;
    teamId: string;
    vehicleClass: string;
  }
  const remoteCars = new Map<string, RemoteCarVisual>();
  const clearRemoteCars = (): void => {
    for (const rc of remoteCars.values()) {
      sceneManager.scene.remove(rc.mesh.root);
      rc.mesh.dispose();
      rc.labelEl.remove();
    }
    remoteCars.clear();
  };
  let lastNetSendMs = 0;
  let isMpRace = false;
  const projVec = new THREE.Vector3();

  let appMode: AppMode = 'menu';
  let paused = false;
  let activeCircuit: BuiltCircuit | null = null;
  let trackRenderer: TrackRenderer | null = null;
  let activeConfig: RaceLaunchConfig | null = null;
  let playerSpawnSlot = { position: { ...SHOWROOM_POS }, yawRad: 0 };
  let finishShown = false;
  let prevLitRedLights = 0;
  let prevGreenLightOn = false;
  let elapsedSec = 0;
  let lastTrackHintIdx: number | undefined;

  // 5. Helpers for Pause, Reset, Launch, Return to Menu
  const resetRaceOrCar = (fullRestart: boolean): void => {
    if (appMode !== 'playing' || !activeCircuit || !activeConfig) return;

    if (fullRestart) {
      finishShown = false;
      mainMenu.hideFinishSummary();
      aiManager.resetPositions();
      const playerSlotIdx =
        activeConfig.sessionMode === 'race' ? aiManager.getPlayerGridSlotIndex() : 0;
      const slot = activeCircuit.gridSlots[playerSlotIdx] ?? activeCircuit.gridSlots[0];
      playerSpawnSlot = { position: { ...slot.position }, yawRad: slot.yawRad };
      vehicle.reset(playerSpawnSlot.position, playerSpawnSlot.yawRad);
      raceManager.startSession(
        activeCircuit,
        activeConfig.sessionMode,
        activeConfig.lapCount,
        activeTeam,
        playerSlotIdx,
      );
      prevLitRedLights = 0;
      prevGreenLightOn = false;
    } else {
      // Quick repair + respawn on current track position
      const proj = projectOntoCircuit(activeCircuit, vehicle.getTelemetry().position, lastTrackHintIdx);
      const s = proj.sample;
      const yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
      vehicle.reset({ x: s.pos.x, y: s.pos.y + 0.72, z: s.pos.z }, yaw);
    }

    effectsManager.reset();
    pitManager.reset(activeTireCompound);
    safetyCarManager.reset();
    trackRenderer?.setPitCrewState(false, 0);
    replayRecorder.reset();
    finalLapRadioSaid = false;
    lowTireRadioSaid = false;
    damageRadioSaid = false;
    lastChampAwarded = false;
    ghostMesh.root.visible = false;
    inReplay = false;
    replayBarRoot.classList.add('hidden');
    inputManager.resetInputs();
    cameraController.resetSmoothing();
    paused = false;
    mainMenu.setPaused(false);
    inputManager.setInputBlocked(false);
    soundEngine.setActive(true);
  };

  const togglePause = (): void => {
    if (inReplay) {
      exitReplay();
      return;
    }
    if (appMode !== 'playing' || finishShown) return;
    paused = !paused;
    mainMenu.setPaused(
      paused,
      activeCircuit ? `${activeCircuit.name} • ${activeTeam.name}` : 'APEX FORMULA 2026',
      replayRecorder.getDuration() > 1,
    );
    inputManager.setInputBlocked(paused);
    touchControls.setVisible(!paused && !inReplay);
    soundEngine.setActive(!paused);
  };

  const returnToMenu = (): void => {
    appMode = 'menu';
    paused = false;
    finishShown = false;
    mainMenu.setPaused(false);
    mainMenu.hideFinishSummary();
    hud.hide();

    aiManager.dispose();
    safetyCarManager.reset();
    clearRemoteCars();
    isMpRace = false;
    isChampRace = false;
    touchControls.setVisible(false);
    if (trackRenderer) {
      trackRenderer.dispose();
      trackRenderer = null;
    }
    activeCircuit = null;
    lastTrackHintIdx = undefined;

    vehicle.reset(SHOWROOM_POS, 0);
    effectsManager.reset();
    soundEngine.setActive(false);
    inputManager.setInputBlocked(true);
    inputManager.resetInputs();

    carMesh.setCockpitViewMode(false);
    carMesh.setVehicleClass(activeVehicleClass);
    carMesh.setTeam(activeTeam);
    carMesh.setTireCompound(activeTireCompound);
    carMesh.syncSimplePose(SHOWROOM_POS, 0, 0, 0);
    ghostMesh.root.visible = false;
    inReplay = false;
    replayBarRoot.classList.add('hidden');
    replayRecorder.reset();

    sceneManager.setShowroomMode(true);
    cameraController.setMode('showroom');
    mainMenu.showMenu();
  };

  const startRace = (config: RaceLaunchConfig): void => {
    soundEngine.unlock();
    activeConfig = config;
    activeTeam = config.team;
    activeVehicleClass = config.vehicleClass;
    isMpRace = Boolean(config.isMultiplayer && mpClient.isConnected);
    isChampRace = Boolean(config.isChampionship);
    lastChampAwarded = false;
    finalLapRadioSaid = false;
    lowTireRadioSaid = false;
    damageRadioSaid = false;
    paused = false;
    finishShown = false;
    lastTrackHintIdx = undefined;
    prevLitRedLights = 0;
    prevGreenLightOn = false;

    // Tear down previous track / AI / remote cars
    aiManager.dispose();
    clearRemoteCars();
    if (trackRenderer) {
      trackRenderer.dispose();
      trackRenderer = null;
    }

    // Build real 3D circuit from GeoJSON
    const circuit = buildCircuitFromGeoJson(config.feature);
    activeCircuit = circuit;
    trackRenderer = new TrackRenderer(
      sceneManager.scene,
      world,
      circuit,
      pbrTextures,
      config.weather,
    );

    // Apply weather, quality, audio & car team
    sceneManager.setShowroomMode(false);
    sceneManager.setWeather(config.weather);
    sceneManager.setQuality(config.quality);
    effectsManager.setWeather(config.weather);
    effectsManager.reset();

    soundEngine.setVolume(config.masterVolume);
    soundEngine.setEngineKind(VEHICLE_SPECS[config.vehicleClass].engineKind);
    soundEngine.setActive(true);

    carMesh.setVehicleClass(config.vehicleClass);
    carMesh.setTeam(config.team);
    activeTireCompound = config.weather === 'rain' ? 'wet' : config.tireCompound;
    carMesh.setTireCompound(activeTireCompound);
    pitManager.reset(activeTireCompound);
    ghostMesh.setVehicleClass(config.vehicleClass);
    ghostMesh.root.visible = false;
    replayRecorder.reset();
    inReplay = false;
    replayBarRoot.classList.add('hidden');

    // Setup AI rivals (7 solo, or host-configured aiCount in Co-op!)
    let playerSlotIdx = 0;
    const desiredAiCount = isMpRace ? (config.aiCount ?? 0) : config.sessionMode === 'race' ? 7 : 0;
    if (desiredAiCount > 0) {
      aiManager.setupRace(
        circuit,
        config.team.id,
        config.aiDifficulty,
        config.lapCount,
        desiredAiCount,
        config.vehicleClass,
      );
      playerSlotIdx = aiManager.getPlayerGridSlotIndex();
    }
    if (isMpRace) {
      const snap = mpClient.getSnapshot();
      const idx = snap?.players.findIndex((p) => p.sessionId === mpClient.sessionId) ?? 0;
      playerSlotIdx += Math.max(0, idx);
    }

    const slot = circuit.gridSlots[playerSlotIdx] ?? circuit.gridSlots[0];
    playerSpawnSlot = { position: { ...slot.position }, yawRad: slot.yawRad };
    rebuildPlayerVehicle(config.vehicleClass, playerSpawnSlot.position, playerSpawnSlot.yawRad);
    vehicle.setWetSurface(config.weather === 'rain');
    vehicle.setTireCompound(activeTireCompound);
    vehicle.setSetup(config.setup ?? mainMenu.getSetupForCircuit(config.circuitId));
    safetyCarManager.reset();

    raceManager.startSession(
      circuit,
      config.sessionMode,
      config.lapCount,
      config.team,
      playerSlotIdx,
    );

    hud.setCircuit(circuit);
    hud.setPitBoxInfo(trackRenderer.getPitBoxInfo());
    hud.syncTeam(config.team);
    hud.syncVolume(config.masterVolume, soundEngine.isMuted());

    mainMenu.hideMenu();
    mainMenu.setPaused(false);
    mainMenu.hideFinishSummary();
    hud.show();

    inputManager.resetInputs();
    inputManager.setInputBlocked(false);
    touchControls.setVisible(true);
    cameraController.setMode('chase');
    appMode = 'playing';
  };

  // 6. InputManager, DrivingHud, MainMenu
  const pitCallbacks = {
    onLockToBox: (box: { boxPos: { x: number; y: number; z: number }; yawRad: number }) => {
      vehicle.holdStationary();
      vehicle.body.setTranslation({ x: box.boxPos.x, y: box.boxPos.y + 0.65, z: box.boxPos.z }, true);
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), box.yawRad);
      vehicle.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    },
    onPlayWheelGun: () => soundEngine.playPitWheelGun(),
    onPitCrewState: (active: boolean, progress01: number) => trackRenderer?.setPitCrewState(active, progress01),
    onCompleteService: (compound: TireCompound, repairDamage: boolean, refuelKg: number) => {
      activeTireCompound = compound;
      vehicle.pitService(compound, repairDamage, refuelKg);
      carMesh.setTireCompound(compound);
    },
  };

  const triggerPitRequest = (): void => {
    if (appMode !== 'playing' || paused || inReplay || finishShown) return;
    pitManager.requestPit(activeCircuit, vehicle.getTelemetry(), trackRenderer?.getPitBoxInfo() ?? null, pitCallbacks);
  };

  const triggerCycleNextTire = (): void => {
    if (appMode !== 'playing' || inReplay) return;
    pitManager.cycleNextCompound();
  };

  const inputManager = new InputManager({
    onCycleCamera: () => {
      if (appMode === 'playing' && !paused) {
        cameraController.cycleMode();
      }
    },
    onResetCar: () => {
      if (appMode === 'playing' && !paused && !finishShown) {
        resetRaceOrCar(false);
      }
    },
    onPitRequest: triggerPitRequest,
    onCycleNextTire: triggerCycleNextTire,
    onTogglePause: togglePause,
  });

  const touchControls = new TouchControls(touchRoot, inputManager, {
    onToggleAero: () => inputManager.toggleAeroMode(),
    onPitRequest: triggerPitRequest,
    onCycleCamera: () => cameraController.cycleMode(),
  });
  touchControls.setVisible(false);

  window.addEventListener('keydown', (ev) => {
    if (ev.code === 'KeyL' && appMode === 'playing' && !inReplay && !inputManager.isRebindingActive()) {
      hud.toggleTelemetryGraph();
    }
  });

  const hud = new DrivingHud(
    hudRoot,
    inputManager,
    {
      onSelectTeam: (team) => {
        activeTeam = team;
        carMesh.setTeam(team);
      },
      onSelectQuality: (quality) => sceneManager.setQuality(quality),
      onCycleCamera: () => cameraController.cycleMode(),
      onResetCar: () => resetRaceOrCar(false),
      onTogglePause: togglePause,
      onPitRequest: triggerPitRequest,
      onCycleNextTire: triggerCycleNextTire,
      onToggleMute: () => {
        const nextMuted = !soundEngine.isMuted();
        soundEngine.setMuted(nextMuted);
        return nextMuted;
      },
      onChangeVolume: (vol) => {
        soundEngine.unlock();
        soundEngine.setVolume(vol);
        if (vol > 0.01 && soundEngine.isMuted()) soundEngine.setMuted(false);
      },
    },
    activeTeam,
    sceneManager.getQuality(),
    soundEngine.getVolume(),
  );

  const mainMenu = new MainMenu(
    menuRoot,
    pauseRoot,
    finishRoot,
    inputManager,
    mpClient,
    champManager,
    {
      onSelectVehicleClass: (classId) => {
        activeVehicleClass = classId;
        carMesh.setVehicleClass(classId);
        ghostMesh.setVehicleClass(classId);
      },
      onSelectTeam: (team) => {
        activeTeam = team;
        carMesh.setTeam(team);
        hud.syncTeam(team);
      },
      onSelectTireCompound: (compound) => {
        activeTireCompound = compound;
        carMesh.setTireCompound(compound);
      },
      onChangeSetup: (setup) => {
        vehicle.setSetup(setup);
      },
      onSelectQuality: (quality) => sceneManager.setQuality(quality),
      onChangeVolume: (vol) => {
        soundEngine.unlock();
        soundEngine.setVolume(vol);
        raceRadio.setVolume(vol);
        hud.syncVolume(vol, soundEngine.isMuted());
      },
      onToggleRadio: (enabled) => raceRadio.setEnabled(enabled),
      onToggleTouch: (enabled) => touchControls.setEnabled(enabled),
      onStartRace: startRace,
      onResume: () => {
        if (paused) togglePause();
      },
      onRestart: () => resetRaceOrCar(true),
      onStartReplay: () => enterReplay(finishShown),
      onReturnToMenu: returnToMenu,
    },
    activeTeam,
    sceneManager.getQuality(),
    soundEngine.getVolume(),
    touchControls.isEnabled(),
  );

  // Launch simultaneously when host starts online race
  mpClient.onRaceStart((startCfg) => {
    const feature = mainMenu.getCircuitFeatureById(startCfg.circuitId) ?? mainMenu.getDefaultFeature();
    if (!feature) return;
    const validClass = (startCfg.vehicleClass in VEHICLE_SPECS
      ? startCfg.vehicleClass
      : 'af26') as VehicleClassId;
    const weather = (['day', 'sunset', 'night', 'rain'].includes(startCfg.weather)
      ? startCfg.weather
      : 'day') as WeatherPreset;
    startRace({
      feature,
      circuitId: startCfg.circuitId,
      vehicleClass: validClass,
      team: activeTeam,
      tireCompound: activeTireCompound,
      weather,
      sessionMode: 'race',
      lapCount: startCfg.totalLaps || 5,
      aiDifficulty: startCfg.aiDifficulty ?? 'normal',
      aiCount: startCfg.aiCount ?? 0,
      damageEnabled: startCfg.damageEnabled ?? true,
      penaltiesEnabled: startCfg.penaltiesEnabled ?? true,
      tireWearEnabled: startCfg.tireWearEnabled ?? true,
      quality: sceneManager.getQuality(),
      masterVolume: soundEngine.getVolume(),
      isMultiplayer: true,
    });
  });

  // 7. Load all 40 real circuits from /data/circuits.geojson & enter Showroom
  await mainMenu.loadCircuits();

  sceneManager.setShowroomMode(true);
  cameraController.setMode('showroom');
  inputManager.setInputBlocked(true);
  carMesh.syncSimplePose(SHOWROOM_POS, 0, 0, 0);

  const showroomTelemetry: CarTelemetry = {
    ...vehicle.getTelemetry(),
    position: { ...SHOWROOM_POS },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  };
  cameraController.update(sceneManager.camera, showroomTelemetry, FIXED_PHYSICS_DT);
  sceneManager.update(FIXED_PHYSICS_DT);
  sceneManager.render();

  loadingOverlay.classList.add('hidden');
  mainMenu.showMenu();

  // 8. Fixed 60 Hz simulation & render loop
  let lastTimeMs = performance.now();
  let accumulator = 0;
  let fpsSmooth = 60;
  let lastHudUpdateMs = 0;

  const tick = (nowMs: number): void => {
    requestAnimationFrame(tick);

    const frameDt = Math.min((nowMs - lastTimeMs) / 1000, 0.1);
    lastTimeMs = nowMs;
    if (frameDt > 0) {
      fpsSmooth = fpsSmooth * 0.92 + (1 / frameDt) * 0.08;
    }
    elapsedSec += frameDt;

    if (appMode === 'menu') {
      carMesh.setCockpitViewMode(false);
      carMesh.syncSimplePose(SHOWROOM_POS, 0, 0, 0);
      showroomTelemetry.position.x = SHOWROOM_POS.x;
      showroomTelemetry.position.y = SHOWROOM_POS.y;
      showroomTelemetry.position.z = SHOWROOM_POS.z;
      cameraController.update(sceneManager.camera, showroomTelemetry, Math.max(frameDt, 0.001));
      sceneManager.update(frameDt);
      sceneManager.render();
      return;
    }

    // Post-Race / Pause Replay Playback Mode
    if (inReplay) {
      const startT = replayRecorder.getStartTime();
      const endT = replayRecorder.getEndTime();
      if (replayPlaying && !replayScrubbing) {
        replayTimeSec += frameDt * replaySpeed;
        if (replayTimeSec >= endT) {
          replayTimeSec = endT;
          replayPlaying = false;
          if (replayPlayBtnEl) replayPlayBtnEl.textContent = 'OYNAT';
        }
      }
      const rf = replayRecorder.sampleInterpolated(replayTimeSec);
      if (rf) {
        carMesh.setCockpitViewMode(cameraController.isCockpitMode());
        carMesh.syncSimplePose(rf.player.pos, 0, rf.player.wheelSpin, rf.player.steerRad);
        carMesh.root.quaternion.set(rf.player.quat.x, rf.player.quat.y, rf.player.quat.z, rf.player.quat.w);

        const aiList = aiManager.getCars();
        for (let i = 0; i < Math.min(aiList.length, rf.ai.length); i++) {
          const af = rf.ai[i];
          aiList[i].mesh.syncSimplePose(af.pos, 0, af.wheelSpin, af.steerRad);
          aiList[i].mesh.root.quaternion.set(af.quat.x, af.quat.y, af.quat.z, af.quat.w);
        }

        const replayTelemetry: CarTelemetry = {
          ...vehicle.getTelemetry(),
          position: rf.player.pos,
          rotation: rf.player.quat,
          speedKmh: rf.player.speedKmh,
          speedMs: rf.player.speedKmh / 3.6,
        };
        sceneManager.update(frameDt, rf.player.pos);
        cameraController.update(sceneManager.camera, replayTelemetry, Math.max(frameDt, 0.001));
      }
      trackRenderer?.update(frameDt, elapsedSec);
      sceneManager.render();

      if (replayScrubberEl && !replayScrubbing) {
        const rel = Math.max(0, replayTimeSec - startT);
        replayScrubberEl.value = rel.toFixed(2);
      }
      if (replayTimeEl) {
        const dur = Math.max(0, endT - startT);
        const rel = Math.max(0, Math.min(dur, replayTimeSec - startT));
        replayTimeEl.textContent = `${fmtReplaySec(rel)} / ${fmtReplaySec(dur)}`;
      }
      return;
    }

    // Playing mode
    if (!paused) {
      accumulator += frameDt;
      while (accumulator >= FIXED_PHYSICS_DT) {
        const speedKmh = vehicle.getTelemetry().speedKmh;
        const input = inputManager.sample(FIXED_PHYSICS_DT, speedKmh);
        if (raceManager.isLaunchBlocked()) {
          raceManager.notifyJumpStartThrottle(input.throttle > 0.7);
          input.throttle = 0;
          input.brake = 1;
          vehicle.holdStationary();
        } else if (pitManager.isServicing()) {
          input.throttle = 0;
          input.brake = 1;
          vehicle.holdStationary();
        } else {
          raceManager.notifyJumpStartThrottle(false);
        }
        input.pitLimiter = pitManager.isPitLimiterActive();
        vehicle.step(FIXED_PHYSICS_DT, input);
        world.step();

        const debrisEvents = vehicle.consumeDebrisEvents();
        for (let i = 0; i < debrisEvents.length; i++) {
          const ev = debrisEvents[i];
          effectsManager.spawnDebris(ev.part, ev.pos, ev.vel);
        }

        accumulator -= FIXED_PHYSICS_DT;
      }
    }

    const telemetry = vehicle.getTelemetry();

    // Update Safety Car & AI rivals smoothly every render frame before live standings
    const prevSnap = raceManager.getLastSnapshot();
    const scSnap = safetyCarManager.update(
      paused ? 0 : frameDt,
      activeCircuit,
      (msg) => raceRadio.say('safety_car', msg, 12),
    );
    if (!paused) {
      aiManager.update(
        frameDt,
        raceManager.isAiActive(),
        telemetry.position,
        prevSnap?.playerProgress ?? 0,
        scSnap.speedLimitMs,
      );
    }

    if (aiCollisionCooldown > 0) aiCollisionCooldown -= frameDt;

    const aiSnapshots = aiManager.getStandingsSnapshots();
    const pitPreSnap = pitManager.getSnapshot();
    const raceSnap = raceManager.update(
      paused ? 0 : frameDt,
      telemetry,
      aiSnapshots,
      pitPreSnap.phase === 'in_pit_lane',
      scSnap.phase === 'active',
    );

    // Real Player <-> AI physical collision knockback, damage, sound, vignette & FIA Stewards
    if (!paused && aiCollisionCooldown <= 0 && !pitManager.isServicing()) {
      for (let i = 0; i < aiSnapshots.length; i++) {
        const ai = aiSnapshots[i];
        const dx = telemetry.position.x - ai.position.x;
        const dz = telemetry.position.z - ai.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.01 && dist < 2.65) {
          aiCollisionCooldown = 0.65;
          const nx = dx / dist;
          const nz = dz / dist;
          const aiSpeedMs = ai.speedKmh / 3.6;
          const relSpeed = Math.max(4, Math.abs(telemetry.speedMs - aiSpeedMs));
          const impactG = Math.min(34, 4.2 + relSpeed * 0.95);

          invPlayerQuat
            .set(telemetry.rotation.x, telemetry.rotation.y, telemetry.rotation.z, telemetry.rotation.w)
            .invert();
          localHitVec.set(-nx, 0, -nz).applyQuaternion(invPlayerQuat).normalize();
          const impulseScale = Math.min(9500, 2600 + relSpeed * 220);

          vehicle.applyExternalCollision(
            impactG,
            { x: localHitVec.x, y: localHitVec.y, z: localHitVec.z },
            { x: nx * impulseScale, y: 0, z: nz * impulseScale },
          );
          const colDebris = vehicle.consumeDebrisEvents();
          for (let d = 0; d < colDebris.length; d++) {
            const ev = colDebris[d];
            effectsManager.spawnDebris(ev.part, ev.pos, ev.vel);
          }
          soundEngine.playCrashImpact(impactG);
          cameraController.triggerImpactShake(Math.min(1, impactG / 20));
          hud.triggerImpactFlash();
          raceManager.notifyCollision(impactG);
          break;
        }
      }
    }

    // Trigger Safety Car on major crashes during Race mode
    if (
      !paused &&
      raceSnap.mode === 'race' &&
      (raceSnap.phase === 'racing' || raceSnap.phase === 'lights_out') &&
      (telemetry.damage.lastImpactG > 20 ||
        telemetry.damage.frontWingDetached ||
        telemetry.damage.rearWingDetached ||
        telemetry.damage.wheelDetached.some(Boolean))
    ) {
      safetyCarManager.tryDeploy(
        activeCircuit,
        raceSnap.currentLap,
        raceSnap.playerS,
        (msg) => raceRadio.say('safety_car_deploy', msg, 18),
      );
    }

    // Race Engineer Radio contextual callouts
    if (!paused) {
      if (
        (telemetry.damage.frontWingDetached ||
          telemetry.damage.rearWingDetached ||
          telemetry.damage.wheelDetached.some(Boolean)) &&
        !damageRadioSaid
      ) {
        damageRadioSaid = true;
        raceRadio.say('damage', 'Araçta ağır hasar var! Onarım için pite gel veya R tuşuna bas.', 15);
      }
      if (telemetry.tireState.avgWear < 0.35 && !lowTireRadioSaid) {
        lowTireRadioSaid = true;
        raceRadio.say('tire_wear', 'Lastikler bitmek üzere. Bu tur pite girip değiştirebilirsin.', 25);
      }
      if (
        raceSnap.mode === 'race' &&
        raceSnap.currentLap === raceSnap.totalLaps &&
        raceSnap.totalLaps > 1 &&
        !finalLapRadioSaid
      ) {
        finalLapRadioSaid = true;
        raceRadio.say('final_lap', 'Son tur! Her şeyini ortaya koy!', 40);
      }
    }
    const pitSnap = pitManager.update(
      paused ? 0 : frameDt,
      activeCircuit,
      telemetry,
      trackRenderer?.getPitBoxInfo() ?? null,
      pitCallbacks,
    );

    // Auto-submit valid completed lap times to leaderboard (server + offline cache) & save Ghost lap
    const completedLap = raceManager.consumeCompletedLap();
    if (completedLap && activeCircuit) {
      if (completedLap.valid) {
        replayRecorder.onLapCompleted(completedLap.lapTimeSec);
        void submitLapTime(mainMenu.getServerUrl(), {
          nickname: mainMenu.getNickname(),
          circuitId: activeCircuit.id,
          vehicleClass: activeVehicleClass,
          teamId: activeTeam.id,
          lapTimeMs: Math.round(completedLap.lapTimeSec * 1000),
          penaltiesSec: completedLap.penaltiesSec,
        });
      }
    }

    // Record Replay frames at 30 Hz + update Best-Lap Ghost Car in Antrenman / Sıralama
    if (!paused && !finishShown) {
      replayRecorder.record(frameDt, raceSnap.currentLapTimeSec, telemetry, aiManager.getCars());
      const showGhost =
        (raceSnap.mode === 'practice' || raceSnap.mode === 'qualifying') &&
        replayRecorder.hasBestLapGhost();
      if (showGhost) {
        const gf = replayRecorder.sampleGhost(raceSnap.currentLapTimeSec);
        if (gf) {
          ghostMesh.root.visible = true;
          ghostMesh.syncSimplePose(gf.player.pos, 0, gf.player.wheelSpin, gf.player.steerRad);
          ghostMesh.root.quaternion.set(gf.player.quat.x, gf.player.quat.y, gf.player.quat.z, gf.player.quat.w);
        } else {
          ghostMesh.root.visible = false;
        }
      } else {
        ghostMesh.root.visible = false;
      }
    }

    if (!paused) {
      // Start light audio beeps
      if (raceSnap.litRedLights > prevLitRedLights) {
        soundEngine.playStartBeep(false);
      }
      if (raceSnap.greenLightOn && !prevGreenLightOn && raceSnap.mode === 'race') {
        soundEngine.playStartBeep(true);
        raceRadio.say('start', 'Işıklar söndü! İyi bir kalkış, temiz bir ilk viraj!', 20);
      }
      prevLitRedLights = raceSnap.litRedLights;
      prevGreenLightOn = raceSnap.greenLightOn;
    }

    // Sync 3D track gantry lights & animated scenery
    let groundY = telemetry.position.y - 0.65;
    let kerbIntensity = 0;
    if (activeCircuit) {
      const proj = projectOntoCircuit(activeCircuit, telemetry.position, lastTrackHintIdx);
      lastTrackHintIdx = proj.index;
      groundY = proj.sample.pos.y;
      const halfRoad = proj.sample.roadWidth * 0.5;
      const absLat = Math.abs(proj.lateralOffset);
      if (absLat > halfRoad - 0.8 && absLat < halfRoad + 1.5 && telemetry.speedMs > 5) {
        kerbIntensity = Math.min(1, telemetry.speedMs / 55);
      }
    }

    trackRenderer?.setStartLights(raceSnap.litRedLights, raceSnap.greenLightOn);
    trackRenderer?.update(paused ? 0 : frameDt, elapsedSec);

    // Sync player car visual & cockpit OLED
    carMesh.setCockpitViewMode(cameraController.isCockpitMode());
    carMesh.syncTelemetry(telemetry, formatLapTime(raceSnap.currentLapTimeSec));

    // Audio, haptics & particles
    if (!paused) {
      soundEngine.update(telemetry, kerbIntensity);
      inputManager.updateHaptics(telemetry, kerbIntensity);
      effectsManager.update(telemetry, frameDt, groundY);
    }

    sceneManager.update(frameDt, telemetry.position);
    cameraController.update(sceneManager.camera, telemetry, Math.max(frameDt, 0.001));

    // Online multiplayer sync (20 Hz send + smooth remote cars & floating name tags)
    if (isMpRace && mpClient.isConnected) {
      if (nowMs - lastNetSendMs >= 50) {
        lastNetSendMs = nowMs;
        mpClient.sendCarState({
          x: telemetry.position.x,
          y: telemetry.position.y,
          z: telemetry.position.z,
          qx: telemetry.rotation.x,
          qy: telemetry.rotation.y,
          qz: telemetry.rotation.z,
          qw: telemetry.rotation.w,
          speedKmh: telemetry.speedKmh,
          gear: telemetry.powertrain.gear,
          steerRad: telemetry.steerAngleRad,
          wheelSpin: telemetry.wheels[0].rotationAngle,
          lap: raceSnap.currentLap,
          finished: raceSnap.phase === 'finished',
          lapTimeMs: Math.round(raceSnap.currentLapTimeSec * 1000),
          bestLapMs: raceSnap.bestLapTimeSec !== null ? Math.round(raceSnap.bestLapTimeSec * 1000) : 0,
          frontWingDetached: telemetry.damage.frontWingDetached,
          rearWingDetached: telemetry.damage.rearWingDetached,
        });
      }

      const remotes = mpClient.getInterpolatedRemotes(frameDt);
      const seen = new Set<string>();
      const vw = sceneManager.renderer.domElement.clientWidth || window.innerWidth;
      const vh = sceneManager.renderer.domElement.clientHeight || window.innerHeight;

      for (const r of remotes) {
        seen.add(r.sessionId);
        let vis = remoteCars.get(r.sessionId);
        if (!vis) {
          const team = FICTIONAL_TEAMS.find((t) => t.id === r.teamId) ?? FICTIONAL_TEAMS[1];
          const vc = (r.vehicleClass in VEHICLE_SPECS ? r.vehicleClass : 'af26') as VehicleClassId;
          const mesh = new ProceduralCarMesh(team, pbrTextures, vc);
          sceneManager.scene.add(mesh.root);
          const labelEl = document.createElement('div');
          labelEl.className = 'mp-nametag';
          labelEl.textContent = r.name;
          nametagLayer.appendChild(labelEl);
          vis = { mesh, labelEl, teamId: r.teamId, vehicleClass: r.vehicleClass };
          remoteCars.set(r.sessionId, vis);
        }
        vis.mesh.syncSimplePose(r.pos, 0, r.wheelSpin, r.steerRad);
        vis.mesh.root.quaternion.set(r.quat.x, r.quat.y, r.quat.z, r.quat.w);

        projVec.set(r.pos.x, r.pos.y + 1.55, r.pos.z).project(sceneManager.camera);
        if (projVec.z < 1 && projVec.z > -1) {
          vis.labelEl.style.display = 'block';
          vis.labelEl.style.left = `${(projVec.x * 0.5 + 0.5) * vw}px`;
          vis.labelEl.style.top = `${(-projVec.y * 0.5 + 0.5) * vh}px`;
        } else {
          vis.labelEl.style.display = 'none';
        }
      }

      for (const [id, vis] of remoteCars.entries()) {
        if (!seen.has(id)) {
          sceneManager.scene.remove(vis.mesh.root);
          vis.mesh.dispose();
          vis.labelEl.remove();
          remoteCars.delete(id);
        }
      }
    }

    sceneManager.render();

    // Check race finish modal & award Championship points
    if (raceSnap.phase === 'finished' && !finishShown && activeCircuit) {
      finishShown = true;
      inputManager.setInputBlocked(true);
      touchControls.setVisible(false);
      if (isChampRace && !lastChampAwarded) {
        lastChampAwarded = true;
        champManager.recordRoundResult(raceSnap.standings);
      }
      raceRadio.say('finish', `Dama bayrağı! Yarışı ${raceSnap.playerPosition}. sırada tamamladın.`, 30);
      mainMenu.showFinishSummary(
        activeCircuit.name,
        raceSnap.standings,
        raceSnap.bestLapTimeSec,
        raceSnap.totalRaceTimeSec,
        raceSnap.penaltyLog,
      );
    }

    // Throttled HUD update (~30 Hz)
    if (nowMs - lastHudUpdateMs >= 32) {
      lastHudUpdateMs = nowMs;
      hud.update(
        telemetry,
        fpsSmooth,
        cameraController.getModeLabelTr(),
        raceSnap,
        aiManager.getStandingsSnapshots(),
        pitSnap,
        scSnap,
      );
    }
  };

  requestAnimationFrame(tick);
}

bootstrap().catch((err) => {
  console.error('Apex Formula 2026 başlatılamadı:', err);
  const sub = document.querySelector('.loading-sub');
  if (sub) {
    sub.textContent = `Başlatma hatası: ${err instanceof Error ? err.message : String(err)}`;
  }
});
