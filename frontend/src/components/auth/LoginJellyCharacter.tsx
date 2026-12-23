import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import * as THREE from "three";
import type { JellyMood } from "./authMood";

interface Props {
  mood: JellyMood;
  moodColor: string;
  reactionKey?: number;
  compact?: boolean;
  onPoke?: () => void;
}

function getMoodPose(mood: JellyMood) {
  switch (mood) {
    case "smiling":
      return {
        smileAmp: 1.0,
        mouthScaleX: 1.12,
        eyeScaleY: 1.05,
        lidDropY: 0.22,
        lidScaleY: 0.12,
        lidTilt: 0.0,
        headTiltZ: 0.0,
        tearScale: 0.001,
        orbitDrops: 0.35,
      };
    case "happy":
      return {
        smileAmp: 1.25,
        mouthScaleX: 1.24,
        eyeScaleY: 0.92,
        lidDropY: 0.22,
        lidScaleY: 0.12,
        lidTilt: 0.0,
        headTiltZ: 0.0,
        tearScale: 0.001,
        orbitDrops: 1.0,
      };
    case "fair":
      return {
        smileAmp: 0.04,
        mouthScaleX: 0.85,
        eyeScaleY: 0.96,
        lidDropY: 0.13,
        lidScaleY: 0.45,
        lidTilt: 0.08,
        headTiltZ: 0.11,
        tearScale: 0.001,
        orbitDrops: 0.001,
      };
    case "sad":
      return {
        smileAmp: -0.78,
        mouthScaleX: 0.88,
        eyeScaleY: 0.88,
        lidDropY: 0.085,
        lidScaleY: 0.82,
        lidTilt: 0.28, // outer corners droop gently (/ \)
        headTiltZ: -0.06,
        tearScale: 1.0,
        orbitDrops: 0.001,
      };
    case "angry":
      return {
        smileAmp: -0.88,
        mouthScaleX: 1.05,
        eyeScaleY: 0.84,
        lidDropY: 0.065,
        lidScaleY: 0.96,
        lidTilt: -0.36, // slanted fierce emoji eyes (\ /) molded from jelly lids
        headTiltZ: 0.0,
        tearScale: 0.001,
        orbitDrops: 0.001,
      };
    case "neutral":
    default:
      return {
        smileAmp: 0.52,
        mouthScaleX: 0.88,
        eyeScaleY: 1.0,
        lidDropY: 0.22,
        lidScaleY: 0.12,
        lidTilt: 0.0,
        headTiltZ: 0.0,
        tearScale: 0.001,
        orbitDrops: 0.001,
      };
  }
}

export function LoginJellyCharacter({
  mood,
  moodColor,
  reactionKey = 0,
  compact = false,
  onPoke,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const moodRef = useRef<JellyMood>(mood);
  const colorRef = useRef<string>(moodColor);
  const prevMoodRef = useRef<JellyMood>(mood);
  const impulseRef = useRef({ shake: 0, hop: 0, squish: 0 });
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    colorRef.current = moodColor;
    if (prevMoodRef.current !== mood) {
      if (mood === "angry") {
        impulseRef.current.shake = 1.0;
        impulseRef.current.squish = 0.22;
      } else if (mood === "happy") {
        impulseRef.current.hop = 1.0;
        impulseRef.current.squish = -0.22;
      } else if (mood === "smiling") {
        impulseRef.current.squish = 0.14;
      } else if (mood === "sad") {
        impulseRef.current.squish = 0.14;
      }
      prevMoodRef.current = mood;
    }
    moodRef.current = mood;
  }, [mood, moodColor]);

  useEffect(() => {
    if (reactionKey > 0) {
      impulseRef.current.squish = 0.28;
      if (moodRef.current === "angry") impulseRef.current.shake = 0.9;
      if (moodRef.current === "happy") impulseRef.current.hop = 1.0;
    }
  }, [reactionKey]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = container.clientWidth || 320;
    const height = container.clientHeight || 300;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
    camera.position.set(0, 0.06, 5.7);

    // Exact translucent 3-point glossy website jelly lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0x3b1f6e, 1.45);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.5);
    keyLight.position.set(3.4, 4.8, 4.6);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xffffff, 1.6);
    rimLight.position.set(-4.2, -2.5, 2.8);
    scene.add(rimLight);

    const specPoint = new THREE.PointLight(0xffffff, 2.4, 14);
    specPoint.position.set(-1.8, 2.4, 3.8);
    scene.add(specPoint);

    // Soft contact ground shadow
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x261c47,
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
    });
    const shadowGeo = new THREE.CircleGeometry(1.16, 40);
    const groundShadow = new THREE.Mesh(shadowGeo, shadowMat);
    groundShadow.rotation.x = -Math.PI / 2;
    groundShadow.scale.set(1.06, 0.54, 1);
    groundShadow.position.set(0, -1.36, -0.05);
    scene.add(groundShadow);

    const jellyGroup = new THREE.Group();
    scene.add(jellyGroup);

    // Glossy translucent jelly material matching AgentsAtMe website character
    const initialColor = new THREE.Color(colorRef.current);
    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: initialColor.clone(),
      emissive: initialColor.clone(),
      emissiveIntensity: 0.18,
      roughness: 0.06,
      metalness: 0.02,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      ior: 1.46,
      reflectivity: 0.96,
      transparent: true,
      opacity: 0.95,
    });

    // Plump smooth jelly sphere (NO ears, NO nose, NO colored cheeks)
    const bodyGeo = new THREE.SphereGeometry(1.22, 64, 64);
    const basePositions = new Float32Array(bodyGeo.attributes.position.array);
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    jellyGroup.add(bodyMesh);

    // Deep jelly-tinted glossy material for mouth (never flat stark black)
    const mouthMat = new THREE.MeshPhysicalMaterial({
      color: initialColor.clone().multiplyScalar(0.32),
      emissive: initialColor.clone().multiplyScalar(0.15),
      roughness: 0.08,
      clearcoat: 1.0,
    });

    // Website-style kawaii glossy oval eyes (deep indigo-plum with crisp white highlights)
    const eyeMat = new THREE.MeshPhysicalMaterial({
      color: 0x1c1238,
      roughness: 0.04,
      clearcoat: 1.0,
    });
    const glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    const faceGroup = new THREE.Group();
    jellyGroup.add(faceGroup);

    function createWebsiteEye(side: -1 | 1) {
      const eyeHolder = new THREE.Group();
      eyeHolder.position.set(side * 0.31, 0.15, 1.11);
      eyeHolder.rotation.y = side * 0.22;

      const pupilGroup = new THREE.Group();
      const pupilGeo = new THREE.SphereGeometry(0.145, 24, 24);
      pupilGeo.scale(0.88, 1.18, 0.72);
      const pupil = new THREE.Mesh(pupilGeo, eyeMat);

      const glintMain = new THREE.Mesh(new THREE.SphereGeometry(0.046, 12, 12), glintMat);
      glintMain.position.set(0.042, 0.052, 0.095);

      const glintMini = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 10), glintMat);
      glintMini.position.set(-0.036, -0.045, 0.092);

      pupilGroup.add(pupil, glintMain, glintMini);
      eyeHolder.add(pupilGroup);

      // Molded jelly eyelid cap (same glossy jelly material—creates natural angry/sad eyes with ZERO eyebrow bars!)
      const lidGeo = new THREE.SphereGeometry(0.175, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.56);
      lidGeo.scale(1.06, 1.0, 0.88);
      const lidMesh = new THREE.Mesh(lidGeo, bodyMat);
      lidMesh.position.set(0, 0.22, 0.025);
      lidMesh.scale.y = 0.12;
      eyeHolder.add(lidMesh);

      return { eyeHolder, pupilGroup, lidMesh };
    }

    const leftEye = createWebsiteEye(-1);
    const rightEye = createWebsiteEye(1);
    faceGroup.add(leftEye.eyeHolder, rightEye.eyeHolder);

    // Subtle tear droplet when sad
    const tearMat = new THREE.MeshPhysicalMaterial({
      color: 0xbae6fd,
      emissive: 0x7dd3fc,
      emissiveIntensity: 0.25,
      roughness: 0.05,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.92,
    });
    const tearGeo = new THREE.SphereGeometry(0.064, 16, 16);
    tearGeo.scale(0.84, 1.32, 0.78);
    const tearMesh = new THREE.Mesh(tearGeo, tearMat);
    tearMesh.position.set(-0.37, -0.07, 1.18);
    tearMesh.scale.setScalar(0.001);
    faceGroup.add(tearMesh);

    // Sleek smooth single-piece Capsule mouth (deformed gently into smooth emoji arcs—no dots, no waves!)
    const mouthGeo = new THREE.CapsuleGeometry(0.023, 0.28, 10, 28);
    mouthGeo.rotateZ(Math.PI / 2);
    const mouthBasePos = new Float32Array(mouthGeo.attributes.position.array);
    const mouthMesh = new THREE.Mesh(mouthGeo, mouthMat);
    mouthMesh.position.set(0, -0.22, 1.245);
    faceGroup.add(mouthMesh);

    // 2 cute orbiting baby jelly drops (like website jelly!) that peek out when joyful/happy
    const miniDrops: Array<{ group: THREE.Group; phase: number }> = [];
    for (let i = 0; i < 2; i++) {
      const dg = new THREE.Group();
      const dBody = new THREE.Mesh(new THREE.SphereGeometry(0.19, 20, 20), bodyMat);
      dBody.scale.set(1.06, 0.94, 0.94);
      const de1 = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 12), eyeMat);
      de1.position.set(-0.05, 0.02, 0.175);
      const de2 = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 12), eyeMat);
      de2.position.set(0.05, 0.02, 0.175);
      dg.add(dBody, de1, de2);
      dg.scale.setScalar(0.001);
      scene.add(dg);
      miniDrops.push({ group: dg, phase: i * Math.PI });
    }

    // Track pointer across window
    const pointerTarget = { x: 0, y: 0 };
    const pointerCurrent = { x: 0, y: 0 };

    function handlePointerMove(e: PointerEvent) {
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      pointerTarget.x = THREE.MathUtils.clamp((e.clientX - cx) / Math.max(window.innerWidth * 0.45, 300), -1, 1);
      pointerTarget.y = THREE.MathUtils.clamp((cy - e.clientY) / Math.max(window.innerHeight * 0.45, 260), -1, 1);
    }
    window.addEventListener("pointermove", handlePointerMove, { passive: true });

    function handleResize() {
      if (!container) return;
      const w = container.clientWidth || 320;
      const h = container.clientHeight || 300;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    const cur = {
      color: initialColor.clone(),
      smileAmp: 0.52,
      mouthScaleX: 0.88,
      eyeScaleY: 1.0,
      lidDropY: 0.22,
      lidScaleY: 0.12,
      lidTilt: 0.0,
      headTiltZ: 0.0,
      tearScale: 0.001,
      orbitDrops: 0.001,
      squish: 0,
      squishVel: 0,
      blinkPhase: 0,
      nextBlinkAt: 2.5,
    };

    const clock = new THREE.Clock();
    let rafId = 0;

    function animate() {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.elapsedTime;
      const currentMood = moodRef.current;
      const pose = getMoodPose(currentMood);

      // Smooth jelly & mouth tint lerp
      const targetColor = new THREE.Color(colorRef.current);
      cur.color.lerp(targetColor, 1 - Math.exp(-dt * 8));
      bodyMat.color.copy(cur.color);
      bodyMat.emissive.copy(cur.color);
      mouthMat.color.copy(cur.color).lerp(new THREE.Color(0x1c1238), 0.72);
      mouthMat.emissive.copy(cur.color).multiplyScalar(0.04);

      pointerCurrent.x = THREE.MathUtils.lerp(pointerCurrent.x, pointerTarget.x, 1 - Math.exp(-dt * 9));
      pointerCurrent.y = THREE.MathUtils.lerp(pointerCurrent.y, pointerTarget.y, 1 - Math.exp(-dt * 9));

      // Physics squish & reaction impulses
      const imp = impulseRef.current;
      imp.shake = Math.max(0, imp.shake - dt * 1.9);
      imp.hop = Math.max(0, imp.hop - dt * 1.6);
      if (Math.abs(imp.squish) > 0.001) {
        cur.squishVel += imp.squish * 0.42;
        imp.squish *= 0.6;
      }

      const springForce = -115 * cur.squish - 10 * cur.squishVel;
      cur.squishVel += springForce * dt;
      cur.squish += cur.squishVel * dt;

      // Soft organic website-style jelly wobble
      const posAttr = bodyGeo.attributes.position;
      const wobbleSpeed = currentMood === "angry" ? 5.0 : currentMood === "happy" ? 3.8 : 2.3;
      const wobbleAmp = currentMood === "angry" ? 0.025 : 0.022;
      for (let i = 0; i < posAttr.count; i++) {
        const bx = basePositions[i * 3];
        const by = basePositions[i * 3 + 1];
        const bz = basePositions[i * 3 + 2];
        const plump = 1 + (by < 0 ? Math.abs(by) * 0.045 : 0);
        const wave =
          Math.sin(elapsed * wobbleSpeed + by * 2.1 + bx * 1.6) * wobbleAmp +
          Math.cos(elapsed * (wobbleSpeed * 0.8) + bz * 1.8) * (wobbleAmp * 0.55);
        posAttr.setXYZ(i, bx * plump * (1 + wave), by * (1 - wave * 0.5), bz * plump * (1 + wave));
      }
      posAttr.needsUpdate = true;
      bodyGeo.computeVertexNormals();

      // Head orientation faces cursor + subtle mood motion
      const angryShakeX =
        currentMood === "angry" ? Math.sin(elapsed * 22) * (0.035 + imp.shake * 0.11) : Math.sin(elapsed * 16) * imp.shake * 0.06;
      const happyHopY =
        currentMood === "happy"
          ? Math.abs(Math.sin(elapsed * 4.2)) * 0.1 + Math.sin(imp.hop * Math.PI) * 0.22
          : Math.sin(elapsed * 2.0) * 0.045;

      jellyGroup.position.x = angryShakeX;
      jellyGroup.position.y = happyHopY;

      const rotYTarget = pointerCurrent.x * 0.48;
      const rotXTarget = -pointerCurrent.y * 0.3 + (currentMood === "sad" ? 0.11 : 0);
      cur.headTiltZ = THREE.MathUtils.lerp(cur.headTiltZ, pose.headTiltZ - pointerCurrent.x * 0.06, 1 - Math.exp(-dt * 8));
      jellyGroup.rotation.y = THREE.MathUtils.lerp(jellyGroup.rotation.y, rotYTarget, 1 - Math.exp(-dt * 10));
      jellyGroup.rotation.x = THREE.MathUtils.lerp(jellyGroup.rotation.x, rotXTarget, 1 - Math.exp(-dt * 10));
      jellyGroup.rotation.z = cur.headTiltZ;

      const sy = 1 - cur.squish + (currentMood === "happy" ? Math.sin(elapsed * 4.2) * 0.03 : Math.sin(elapsed * 2.0) * 0.015);
      const sxz = 1 / Math.sqrt(Math.max(0.68, sy));
      jellyGroup.scale.set(sxz, sy, sxz);

      const shadowShrink = THREE.MathUtils.clamp(1 - happyHopY * 0.7, 0.72, 1.08);
      groundShadow.scale.set(1.06 * shadowShrink, 0.54 * shadowShrink, 1);

      // Blinking
      if (elapsed >= cur.nextBlinkAt) {
        cur.blinkPhase = 1.0;
        cur.nextBlinkAt = elapsed + 2.7 + Math.random() * 2.2;
      }
      cur.blinkPhase = Math.max(0, cur.blinkPhase - dt * 7.5);
      const blinkMult = cur.blinkPhase > 0.5 ? 1 - (cur.blinkPhase - 0.5) * 1.85 : 1 - cur.blinkPhase * 1.85;

      // Interpolate facial pose
      const fLerp = 1 - Math.exp(-dt * 10);
      cur.smileAmp = THREE.MathUtils.lerp(cur.smileAmp, pose.smileAmp, fLerp);
      cur.mouthScaleX = THREE.MathUtils.lerp(cur.mouthScaleX, pose.mouthScaleX, fLerp);
      cur.eyeScaleY = THREE.MathUtils.lerp(cur.eyeScaleY, pose.eyeScaleY, fLerp);
      cur.lidDropY = THREE.MathUtils.lerp(cur.lidDropY, pose.lidDropY, fLerp);
      cur.lidScaleY = THREE.MathUtils.lerp(cur.lidScaleY, pose.lidScaleY, fLerp);
      cur.lidTilt = THREE.MathUtils.lerp(cur.lidTilt, pose.lidTilt, fLerp);
      cur.tearScale = THREE.MathUtils.lerp(cur.tearScale, pose.tearScale, fLerp);
      cur.orbitDrops = THREE.MathUtils.lerp(cur.orbitDrops, pose.orbitDrops, fLerp);

      const finalEyeY = Math.max(0.08, cur.eyeScaleY * Math.max(0.1, blinkMult));
      leftEye.pupilGroup.scale.y = finalEyeY;
      rightEye.pupilGroup.scale.y = finalEyeY;

      const pupilOffX = THREE.MathUtils.clamp(pointerCurrent.x * 0.045, -0.045, 0.045);
      const pupilOffY = THREE.MathUtils.clamp(pointerCurrent.y * 0.038, -0.038, 0.038);
      leftEye.pupilGroup.position.set(pupilOffX, pupilOffY, 0);
      rightEye.pupilGroup.position.set(pupilOffX, pupilOffY, 0);

      // Smooth jelly eyelids (hidden cleanly when wide open/smiling)
      leftEye.lidMesh.visible = cur.lidScaleY > 0.18;
      leftEye.lidMesh.position.y = cur.lidDropY;
      leftEye.lidMesh.scale.y = cur.lidScaleY;
      leftEye.lidMesh.rotation.z = cur.lidTilt;

      const rightLidScale = currentMood === "fair" ? 0.12 : cur.lidScaleY;
      rightEye.lidMesh.visible = rightLidScale > 0.18;
      rightEye.lidMesh.position.y = cur.lidDropY;
      rightEye.lidMesh.scale.y = rightLidScale;
      rightEye.lidMesh.rotation.z = -cur.lidTilt;

      // Tear drop shimmer
      tearMesh.scale.setScalar(cur.tearScale);
      tearMesh.position.y = -0.06 - (Math.sin(elapsed * 2.4) * 0.5 + 0.5) * 0.05;

      // Single sleek smooth curved emoji mouth
      const mAttr = mouthGeo.attributes.position;
      for (let i = 0; i < mAttr.count; i++) {
        const bx = mouthBasePos[i * 3];
        const by = mouthBasePos[i * 3 + 1];
        const bz = mouthBasePos[i * 3 + 2];
        const t = THREE.MathUtils.clamp(bx / 0.16, -1, 1);
        const curveY = (t * t - 0.48) * cur.smileAmp * 0.14;
        const hugZ = (1 - t * t) * 0.035;
        mAttr.setXYZ(i, bx, by + curveY, bz + hugZ);
      }
      mAttr.needsUpdate = true;
      mouthGeo.computeVertexNormals();
      mouthMesh.scale.x = cur.mouthScaleX;

      // Orbiting mini joyful jelly drops (website style!)
      miniDrops.forEach((drop, idx) => {
        const angle = elapsed * 1.4 + drop.phase;
        const r = 1.65;
        drop.group.position.set(Math.cos(angle) * r, 0.3 + Math.sin(angle * 2) * 0.25, Math.sin(angle) * 0.45);
        drop.group.scale.setScalar(cur.orbitDrops);
        drop.group.rotation.y = pointerCurrent.x * 0.3 + idx * 0.2;
      });

      renderer.render(scene, camera);
    }

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", handlePointerMove);
      resizeObserver.disconnect();
      bodyGeo.dispose();
      bodyMat.dispose();
      mouthGeo.dispose();
      mouthMat.dispose();
      tearGeo.dispose();
      tearMat.dispose();
      eyeMat.dispose();
      glintMat.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      renderer.dispose();
    };
  }, []);

  function handleClick() {
    impulseRef.current.squish = 0.32;
    if (onPoke) onPoke();
  }

  return (
    <div
      className={`relative w-full select-none ${
        compact
          ? "h-[104px] sm:h-[165px] lg:h-[210px] xl:h-[245px]"
          : "h-[260px] sm:h-[310px]"
      }`}
    >
      {/* Expressive Ambient Mood Background Cues */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[36px]">
        <AnimatePresence mode="wait">
          {mood === "happy" && (
            <motion.div
              key="bg-happy"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0"
            >
              {[
                { left: "16%", top: "24%", delay: 0 },
                { left: "82%", top: "22%", delay: 0.3 },
                { left: "22%", top: "72%", delay: 0.5 },
                { left: "78%", top: "70%", delay: 0.2 },
              ].map((dot, i) => (
                <motion.span
                  key={i}
                  animate={{ y: [-4, -14, -4], scale: [0.8, 1.2, 0.8], opacity: [0.45, 0.9, 0.45] }}
                  transition={{ repeat: Infinity, duration: 2.2, delay: dot.delay }}
                  style={{ left: dot.left, top: dot.top }}
                  className="absolute text-emerald-500 font-black text-base"
                >
                  ✦
                </motion.span>
              ))}
            </motion.div>
          )}

          {mood === "angry" && (
            <motion.div
              key="bg-angry"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 flex items-center justify-center"
            >
              <motion.div
                animate={{ scale: [0.92, 1.08, 0.92], opacity: [0.22, 0.42, 0.22] }}
                transition={{ repeat: Infinity, duration: 1.1 }}
                className="w-56 h-56 rounded-full border-4 border-red-400/40"
              />
            </motion.div>
          )}

          {mood === "sad" && (
            <motion.div
              key="bg-sad"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0"
            >
              {[
                { left: "20%", delay: 0 },
                { left: "32%", delay: 0.7 },
                { left: "72%", delay: 0.35 },
                { left: "84%", delay: 1.0 },
              ].map((drop, i) => (
                <motion.span
                  key={i}
                  animate={{ y: [20, 210], opacity: [0, 0.55, 0] }}
                  transition={{ repeat: Infinity, duration: 2.4, delay: drop.delay, ease: "easeIn" }}
                  style={{ left: drop.left }}
                  className="absolute w-1.5 h-3.5 rounded-full bg-blue-400/50"
                />
              ))}
            </motion.div>
          )}

          {(mood === "smiling" || mood === "fair") && (
            <motion.div
              key="bg-soft"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0"
            >
              {[
                { left: "18%", top: "28%", size: "w-3 h-3" },
                { left: "80%", top: "30%", size: "w-2.5 h-2.5" },
                { left: "76%", top: "72%", size: "w-3.5 h-3.5" },
              ].map((orb, i) => (
                <motion.span
                  key={i}
                  animate={{ y: [0, -10, 0], opacity: [0.25, 0.55, 0.25] }}
                  transition={{ repeat: Infinity, duration: 2.6, delay: i * 0.4 }}
                  style={{ left: orb.left, top: orb.top }}
                  className={`absolute rounded-full bg-white/75 ${orb.size}`}
                />
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 3D Jelly Canvas */}
      <div
        ref={containerRef}
        onClick={handleClick}
        role="button"
        tabIndex={0}
        aria-label={`Interactive 3D jelly companion feeling ${mood}`}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") handleClick();
        }}
        className="relative z-10 w-full h-full cursor-pointer focus:outline-none"
      >
        {webglFailed && (
          <div className="w-full h-full flex items-center justify-center">
            <div
              className="w-40 h-40 rounded-full shadow-2xl flex flex-col items-center justify-center gap-3 transition-colors duration-300"
              style={{ backgroundColor: moodColor }}
            >
              <div className="flex gap-6">
                <div className="w-3.5 h-4.5 rounded-full bg-[#1c1238]" />
                <div className="w-3.5 h-4.5 rounded-full bg-[#1c1238]" />
              </div>
              <div className="w-8 h-1 rounded-full bg-[#1c1238]/60" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
