import * as THREE from 'three';
import type { CarTelemetry } from '@apex/shared';

export type CameraMode = 'cockpit' | 'tcam' | 'tcam_close' | 'chase' | 'tv' | 'showroom';

const PLAYABLE_MODES: readonly CameraMode[] = ['chase', 'tcam', 'tcam_close', 'cockpit', 'tv'];

const CAMERA_LABELS_TR: Record<CameraMode, string> = {
  cockpit: 'Kokpit',
  tcam: 'T-Cam',
  tcam_close: 'Burun / Halo',
  chase: 'Takip',
  tv: 'TV Yayını',
  showroom: 'Vitrin',
};

export class CameraController {
  private mode: CameraMode = 'showroom';
  private readonly smoothPos = new THREE.Vector3(0, 3.4, 8.5);
  private readonly smoothLook = new THREE.Vector3(0, 0.9, -4);
  private initialized = false;
  private showroomAngle = 0.62;
  private simTime = 0;

  // Smoothed G-force head sway & bump vibration states
  private swayLat = 0;
  private swayLong = 0;
  private swayRoll = 0;
  private bumpOffset = 0;
  private prevFrontCompAvg = 0;
  private impactShake = 0;
  private lastKnownImpactG = 0;

  // Trackside TV Broadcast camera station state
  private readonly tvStationPos = new THREE.Vector3();
  private readonly tvLookSmooth = new THREE.Vector3();
  private readonly tvVelDir = new THREE.Vector3();
  private readonly tvRightDir = new THREE.Vector3();
  private tvStationInitialized = false;
  private tvStationSide = 1;

  // Scratch math objects to avoid per-frame allocations
  private readonly carPos = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly offset = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly localUp = new THREE.Vector3();
  private readonly rollQuat = new THREE.Quaternion();
  private readonly forwardAxis = new THREE.Vector3(0, 0, -1);

  public getMode(): CameraMode {
    return this.mode;
  }

  public isCockpitMode(): boolean {
    return this.mode === 'cockpit';
  }

  public getModeLabelTr(): string {
    return CAMERA_LABELS_TR[this.mode];
  }

  public setMode(mode: CameraMode): void {
    this.mode = mode;
    this.initialized = false;
    this.tvStationInitialized = false;
    this.swayLat = 0;
    this.swayLong = 0;
    this.swayRoll = 0;
    this.bumpOffset = 0;
  }

  public cycleMode(): CameraMode {
    const idx = PLAYABLE_MODES.indexOf(this.mode);
    this.mode = PLAYABLE_MODES[(idx + 1) % PLAYABLE_MODES.length];
    this.initialized = false;
    this.tvStationInitialized = false;
    return this.mode;
  }

  public resetSmoothing(): void {
    this.initialized = false;
    this.tvStationInitialized = false;
    this.swayLat = 0;
    this.swayLong = 0;
    this.swayRoll = 0;
    this.bumpOffset = 0;
    this.impactShake = 0;
    this.lastKnownImpactG = 0;
  }

  public setShowroomAngle(angleRad: number): void {
    this.showroomAngle = angleRad;
  }

  public triggerImpactShake(intensity01: number): void {
    this.impactShake = Math.min(1, Math.max(this.impactShake, intensity01));
  }

  public update(camera: THREE.PerspectiveCamera, telemetry: CarTelemetry, dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0.0005), 0.05);
    this.simTime += safeDt;

    const carX = telemetry.position.x;
    const carY = telemetry.position.y;
    const carZ = telemetry.position.z;
    this.carPos.set(carX, carY, carZ);
    this.quat.set(telemetry.rotation.x, telemetry.rotation.y, telemetry.rotation.z, telemetry.rotation.w);

    // Track impact G spike from DamageState telemetry
    const impactG = telemetry.damage?.lastImpactG ?? 0;
    if (impactG > 6 && impactG !== this.lastKnownImpactG) {
      this.impactShake = Math.max(this.impactShake, Math.min((impactG - 4) / 28, 1));
    }
    this.lastKnownImpactG = impactG;
    this.impactShake *= Math.exp(-9.5 * safeDt);

    // Suspension compression rate for bump vibration
    const frontCompAvg = (telemetry.wheels[0].compression + telemetry.wheels[1].compression) * 0.5;
    const compDelta = Math.abs(frontCompAvg - this.prevFrontCompAvg) / safeDt;
    this.prevFrontCompAvg = frontCompAvg;
    const speedNorm = Math.min(telemetry.speedKmh / 350, 1);

    const targetLat = THREE.MathUtils.clamp(telemetry.accelerationG.lateral * 0.011, -0.048, 0.048);
    const targetLong = THREE.MathUtils.clamp(telemetry.accelerationG.longitudinal * 0.009, -0.036, 0.042);
    const targetRoll = THREE.MathUtils.clamp(-telemetry.accelerationG.lateral * 0.012, -0.055, 0.055);
    const alphaSway = 1 - Math.exp(-8.5 * safeDt);
    this.swayLat += (targetLat - this.swayLat) * alphaSway;
    this.swayLong += (targetLong - this.swayLong) * alphaSway;
    this.swayRoll += (targetRoll - this.swayRoll) * alphaSway;

    const roadBuzz =
      speedNorm * (Math.sin(this.simTime * 38) * 0.0018 + Math.sin(this.simTime * 61) * 0.0012);
    const kerbBuzz = Math.min(compDelta * 0.0045, 0.014) * Math.sin(this.simTime * 47);
    const targetBump = roadBuzz + kerbBuzz;
    this.bumpOffset += (targetBump - this.bumpOffset) * (1 - Math.exp(-26 * safeDt));

    const shakeAmp = this.impactShake * 0.06;
    const shakeX = shakeAmp * Math.sin(this.simTime * 97);
    const shakeY = shakeAmp * Math.cos(this.simTime * 113);

    if (this.mode === 'showroom') {
      // Smooth studio 3/4 hero orbit framed cleanly between left/right menu panels
      this.showroomAngle += safeDt * 0.24;
      const radius = 6.9;
      const heightWave = Math.sin(this.showroomAngle * 0.55) * 0.2;
      const camX = carX + Math.sin(this.showroomAngle) * radius;
      const camZ = carZ + Math.cos(this.showroomAngle) * radius;
      const camY = carY + 1.52 + heightWave;
      camera.up.copy(this.worldUp);
      camera.position.set(camX, camY, camZ);
      camera.lookAt(carX, carY + 0.30, carZ - 0.1);
      if (Math.abs(camera.fov - 42) > 0.08) {
        camera.fov = 42;
        camera.updateProjectionMatrix();
      }
      return;
    }

    if (this.mode === 'tv') {
      // Trackside TV Broadcast camera: stationary roadside lens with telephoto distance zoom
      const speedSq =
        telemetry.velocity.x * telemetry.velocity.x + telemetry.velocity.z * telemetry.velocity.z;
      if (speedSq > 4.0) {
        this.tvVelDir.set(telemetry.velocity.x, 0, telemetry.velocity.z).normalize();
      } else {
        this.tvVelDir.set(0, 0, -1).applyQuaternion(this.quat);
        this.tvVelDir.y = 0;
        if (this.tvVelDir.lengthSq() > 0.0001) this.tvVelDir.normalize();
        else this.tvVelDir.set(0, 0, -1);
      }

      const distToStation = this.tvStationInitialized
        ? this.carPos.distanceTo(this.tvStationPos)
        : Infinity;
      const needCut = !this.tvStationInitialized || distToStation > 68;

      if (needCut) {
        this.tvStationSide = -this.tvStationSide;
        this.tvRightDir.set(-this.tvVelDir.z, 0, this.tvVelDir.x);
        this.tvStationPos
          .copy(this.carPos)
          .addScaledVector(this.tvVelDir, 55)
          .addScaledVector(this.tvRightDir, this.tvStationSide * 13);
        this.tvStationPos.y = carY + 5.2;
        this.tvLookSmooth.set(carX, carY + 0.45, carZ);
        this.tvStationInitialized = true;
      }

      this.lookTarget.set(carX, carY + 0.45, carZ);
      const lookAlpha = 1 - Math.exp(-14 * safeDt);
      this.tvLookSmooth.lerp(this.lookTarget, lookAlpha);

      camera.up.copy(this.worldUp);
      camera.position.copy(this.tvStationPos);
      camera.lookAt(this.tvLookSmooth);

      // Telephoto zoom: tight 24° when far (~60m), widening to 48° as car passes right past lens
      const actualDist = camera.position.distanceTo(this.lookTarget);
      const zoomT = THREE.MathUtils.clamp((actualDist - 12) / 52, 0, 1);
      const targetFov = 48 - zoomT * 24;
      if (Math.abs(camera.fov - targetFov) > 0.08) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-8 * safeDt));
        camera.updateProjectionMatrix();
      }
      return;
    }

    if (this.mode === 'cockpit') {
      // Calibrated eye-line for Formula cars (y=0.53) and GT Safety Car cabin (y=0.80):
      // Frames the crisp 512x256 OLED steering wheel in lower third, side mirrors on flanks,
      // and clear unobstructed track view ahead over the nose/hood.
      const isGt = telemetry.vehicleClass === 'safety_gt';
      const eyeX = this.swayLat + shakeX * 0.45;
      const eyeY = (isGt ? 0.80 : 0.53) + this.bumpOffset + this.swayLong * 0.22 + shakeY * 0.45;
      const eyeZ = (isGt ? -0.04 : -0.075) + this.swayLong * 0.65;

      this.offset.set(eyeX, eyeY, eyeZ).applyQuaternion(this.quat).add(this.carPos);

      // Gentle look-into-corner apex anticipation
      const lookX = telemetry.steerAngleRad * 1.45 + this.swayLat * 0.5;
      const lookY = (isGt ? 0.56 : 0.24) + this.bumpOffset * 2.2 - Math.max(0, -this.swayLong) * 0.6;
      this.lookTarget.set(lookX, lookY, -10.5).applyQuaternion(this.quat).add(this.carPos);

      // Apply car orientation + subtle G-force head roll for authentic cockpit feel
      this.localUp.set(0, 1, 0).applyQuaternion(this.quat);
      this.forwardAxis.set(0, 0, -1).applyQuaternion(this.quat);
      this.rollQuat.setFromAxisAngle(this.forwardAxis, this.swayRoll + shakeX * 0.18);
      camera.up.copy(this.localUp).applyQuaternion(this.rollQuat);

      camera.position.copy(this.offset);
      camera.lookAt(this.lookTarget);

      const targetFov = 71 + speedNorm * 8.5;
      if (Math.abs(camera.fov - targetFov) > 0.08) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-8 * safeDt));
        camera.updateProjectionMatrix();
      }
      this.smoothPos.copy(this.offset);
      this.smoothLook.copy(this.lookTarget);
      this.initialized = true;
      return;
    }

    if (this.mode === 'tcam_close') {
      // Low dramatic nose/halo mount right above the helmet & mirrors
      this.offset
        .set(
          this.swayLat * 0.35 + shakeX * 0.4,
          0.98 + this.bumpOffset * 0.8 + shakeY * 0.4,
          0.02 + this.swayLong * 0.25,
        )
        .applyQuaternion(this.quat)
        .add(this.carPos);
      this.lookTarget
        .set(telemetry.steerAngleRad * 0.8, 0.44, -15.5)
        .applyQuaternion(this.quat)
        .add(this.carPos);

      camera.up.set(0, 1, 0).applyQuaternion(this.quat).lerp(this.worldUp, 0.35).normalize();
      camera.position.copy(this.offset);
      camera.lookAt(this.lookTarget);

      const targetFov = 67 + speedNorm * 10;
      if (Math.abs(camera.fov - targetFov) > 0.08) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-7 * safeDt));
        camera.updateProjectionMatrix();
      }
      return;
    }

    if (this.mode === 'tcam') {
      // Broadcast TV pod camera slightly offset above the airbox intake
      this.offset
        .set(
          0.04 + this.swayLat * 0.45 + shakeX * 0.5,
          1.22 + this.bumpOffset * 0.7 + shakeY * 0.5,
          0.5 + this.swayLong * 0.3,
        )
        .applyQuaternion(this.quat)
        .add(this.carPos);
      this.lookTarget
        .set(telemetry.steerAngleRad * 0.9, 0.48, -19)
        .applyQuaternion(this.quat)
        .add(this.carPos);

      camera.up.set(0, 1, 0).applyQuaternion(this.quat).lerp(this.worldUp, 0.55).normalize();
      camera.position.copy(this.offset);
      camera.lookAt(this.lookTarget);

      const targetFov = 64 + speedNorm * 10;
      if (Math.abs(camera.fov - targetFov) > 0.08) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-7 * safeDt));
        camera.updateProjectionMatrix();
      }
      return;
    }

    // Smooth Chase camera with dynamic speed pullback, lateral swing, and FOV surge
    const latLag = THREE.MathUtils.clamp(-telemetry.accelerationG.lateral * 0.06, -0.35, 0.35);
    this.offset
      .set(
        latLag + shakeX * 0.9,
        2.12 + speedNorm * 0.28 + shakeY * 0.9,
        6.15 + speedNorm * 1.15 - Math.min(0, this.swayLong * 4.5),
      )
      .applyQuaternion(this.quat)
      .add(this.carPos);
    this.lookTarget
      .set(telemetry.steerAngleRad * 0.65, 0.66, -7.2)
      .applyQuaternion(this.quat)
      .add(this.carPos);

    if (!this.initialized) {
      this.smoothPos.copy(this.offset);
      this.smoothLook.copy(this.lookTarget);
      this.initialized = true;
    } else {
      const alphaPos = 1 - Math.exp(-10.5 * safeDt);
      const alphaLook = 1 - Math.exp(-15.0 * safeDt);
      this.smoothPos.lerp(this.offset, alphaPos);
      this.smoothLook.lerp(this.lookTarget, alphaLook);
    }

    camera.up.copy(this.worldUp);
    camera.position.copy(this.smoothPos);
    camera.lookAt(this.smoothLook);

    const targetFov = 58 + speedNorm * 14;
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-6 * safeDt));
      camera.updateProjectionMatrix();
    }
  }
}
