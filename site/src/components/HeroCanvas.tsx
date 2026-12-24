import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import Ola from "ola";
import { PauseIcon, PlayIcon } from "./Icons";

interface HeroCanvasProps { theme: "dark" | "light"; activeLayerIndex: number; }

export function HeroCanvas({ theme, activeLayerIndex }: HeroCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [paused, setPaused] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  const [failed, setFailed] = useState(false);
  const pausedRef = useRef(paused);
  const themeRef = useRef(theme);
  const layerRef = useRef(activeLayerIndex);
  pausedRef.current = paused;
  themeRef.current = theme;
  layerRef.current = activeLayerIndex;

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); }
    catch { setFailed(true); return; }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const w = wrap.clientWidth || 480;
    const h = wrap.clientHeight || 340;
    renderer.setSize(w, h, false);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, w / h, 0.1, 60);
    camera.position.set(1.6, 1.8, 9.2);
    camera.lookAt(0, 0, 0);

    const ambient = new THREE.AmbientLight(0xffffff, theme === "light" ? 1.0 : 0.65);
    const key = new THREE.DirectionalLight(0xfff1eb, 1.25);
    key.position.set(4, 6, 8);
    const rim = new THREE.DirectionalLight(0xb92b27, 0.7);
    rim.position.set(-5, -2, 3);
    scene.add(ambient, key, rim);

    const rig = new THREE.Group();
    scene.add(rig);

    const planes: THREE.MeshStandardMaterial[] = [];
    for (let i = 0; i < 6; i++) {
      const z = (i - 2.5) * 0.72;
      const mat = new THREE.MeshStandardMaterial({
        color: i === 0 ? 0xb92b27 : 0x575048,
        metalness: 0.25,
        roughness: 0.45,
        transparent: true,
        opacity: i === 0 ? 0.42 : 0.16,
      });
      planes.push(mat);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.8, 0.08), mat);
      plate.position.set(0, 0, z);
      const edge = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(2.84, 1.84, 0.1)),
        new THREE.LineBasicMaterial({ color: 0x82786c, transparent: true, opacity: 0.55 })
      );
      edge.position.set(0, 0, z);
      rig.add(plate, edge);
    }

    // Deflected incoming probe arcs
    const probeA = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), new THREE.MeshStandardMaterial({ color: 0xb92b27, roughness: 0.3 }));
    probeA.name = "probeA";
    const probeB = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), new THREE.MeshStandardMaterial({ color: 0x474039, roughness: 0.3 }));
    probeB.name = "probeB";
    rig.add(probeA, probeB);

    const tA = new THREE.VectorKeyframeTrack("probeA.position", [0, 1.2, 2.2, 3.6], [0, 0.3, 3.4, 0, 0.2, 1.9, 1.4, 1.2, 2.4, 2.6, 1.8, 3.2]);
    tA.setInterpolation(THREE.InterpolateSmooth);
    const tB = new THREE.VectorKeyframeTrack("probeB.position", [0, 1.4, 2.4, 3.6], [-0.4, -0.3, 3.4, -0.2, -0.1, 0.6, -1.5, -1.1, 1.4, -2.5, -1.6, 2.8]);
    tB.setInterpolation(THREE.InterpolateSmooth);

    const mixer = new THREE.AnimationMixer(rig);
    mixer.clipAction(new THREE.AnimationClip("abk-deflect", 3.6, [tA, tB])).play();
    mixer.update(0.7);

    const pointer = Ola({ x: 0, y: 0 }, 240);
    const onMove = (e: PointerEvent) => {
      const r = wrap.getBoundingClientRect();
      pointer.x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / Math.max(r.width, 1)) * 2 - 1));
      pointer.y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / Math.max(r.height, 1)) * 2 - 1));
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    let inView = true;
    const io = new IntersectionObserver((es) => { inView = es[0]?.isIntersecting ?? true; }, { threshold: 0.05 });
    io.observe(wrap);

    const clock = new THREE.Clock();
    const renderLoop = () => {
      const dt = Math.min(clock.getDelta(), 0.05);
      const isLight = themeRef.current === "light";
      ambient.intensity = isLight ? 1.05 : 0.65;
      planes.forEach((m, i) => {
        const active = i === layerRef.current;
        m.color.setHex(active ? (isLight ? 0xb92b27 : 0xf06e67) : (isLight ? 0x575048 : 0x70685f));
        m.opacity = active ? 0.52 : 0.14;
      });
      if (!pausedRef.current && inView && !document.hidden) {
        mixer.update(dt);
        rig.rotation.y = -0.35 + pointer.x * 0.22;
        rig.rotation.x = pointer.y * -0.1;
      }
      renderer.render(scene, camera);
    };
    renderer.render(scene, camera);
    if (!document.hidden) renderer.setAnimationLoop(renderLoop);
    const onVis = () => {
      if (document.hidden) renderer.setAnimationLoop(null);
      else { clock.getDelta(); renderer.setAnimationLoop(renderLoop); }
    };
    document.addEventListener("visibilitychange", onVis);
    const ro = new ResizeObserver(() => {
      const nw = wrap.clientWidth || 480; const nh = wrap.clientHeight || 340;
      camera.aspect = nw / nh; camera.updateProjectionMatrix();
      renderer.setSize(nw, nh, false); renderer.render(scene, camera);
    });
    ro.observe(wrap);
    return () => {
      renderer.setAnimationLoop(null); document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pointermove", onMove); io.disconnect(); ro.disconnect();
      mixer.stopAllAction(); renderer.dispose();
    };
  }, []);

  return (
    <div ref={wrapRef} className="scene-stage" aria-label="3D stack of six network enforcement defense planes deflecting probe vectors">
      {failed ? <div className="scene-fallback"><p>3D preview unavailable.</p></div> : <canvas ref={canvasRef} className="scene-canvas" />}
      <div className="scene-controls">
        <span className="scene-legend tabular-nums">6 enforcement layers</span>
        <button type="button" className="scene-toggle-btn" data-scene-toggle aria-pressed={paused} onClick={() => setPaused((p) => !p)}>
          {paused ? <PlayIcon size={14} /> : <PauseIcon size={14} />}
          <span>{paused ? "Play 3D scene" : "Pause 3D scene"}</span>
        </button>
      </div>
    </div>
  );
}
