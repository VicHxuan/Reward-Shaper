import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { velocityAt } from "./velocity";
import { sceneVectors } from "./sceneVectors";
import { series } from "./types";
import { Plot } from "./Plot";
import { disposeScene, marker, sceneAssets, setPose } from "./sceneAssets";
import { sceneTrack } from "./sceneTrack";
import type { Episode, Frame } from "./types";
import "./scene.css";

type Props = {
  episode: Episode;
  frame: Frame;
  path: string;
  mode: string;
  scale: number;
  trails: boolean;
  resetKey: number;
  velocities: boolean;
  primaryId?: string;
  obstaclesVisible?: boolean;
  cloudsVisible?: boolean;
  liveVelocity?: boolean;
  logColor?: boolean;
  colorBounds?: [number, number];
  colorValues?: (number | null)[];
  colorField?: string;
  cumulative?: boolean;
  colorDomain?: [number, number];
  onSeek?: (time: number) => void;
};
export function Scene(p: Props) {
  return p.episode.header.scene.entities.length ? (
    <SpatialScene {...p} />
  ) : (
    <SignalScene {...p} />
  );
}
function SignalScene(p: Props) {
  const names = Object.keys(p.episode.header.signal_definitions);
  const [selected, setSelected] = useState("");
  const name = names.includes(selected) ? selected : names[0];
  return (
    <div className="signal-scene" data-testid="signal-scene">
      <h3>状态与动作序列</h3>
      <p>此轨迹没有空间场景。时间轴与奖励曲线保持联动。</p>
      {name ? (
        <>
          <label>
            状态字段
            <select
              name="state-field"
              aria-label="状态字段"
              value={name}
              onChange={(e) => setSelected(e.target.value)}
            >
              {names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <Plot
            episode={p.episode}
            compare={null}
            field={"signal:" + name}
            label={name}
            unit={p.episode.header.signal_definitions[name]?.unit}
            time={p.frame.t_ns / 1e9}
            cumulative={false}
            range={null}
            onRange={() => {}}
            onSeek={p.onSeek ?? (() => {})}
            color="#007d83"
          />
        </>
      ) : (
        <p>没有可显示的状态信号；可在右侧检查奖励与动作。</p>
      )}
    </div>
  );
}
function SpatialScene({
  episode,
  frame,
  path,
  mode,
  scale,
  trails,
  resetKey,
  velocities,
  primaryId,
  obstaclesVisible = true,
  cloudsVisible = true,
  liveVelocity = true,
  logColor = false,
  colorBounds,
  colorValues,
  colorField = "",
  cumulative = false,
  colorDomain = [-1, 1],
  onSeek,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const sceneSpec = episode.header.scene;
  const primary =
    sceneSpec.entities.find((e) => e.id === primaryId) ??
    sceneSpec.entities.find((e) => e.id === sceneSpec.primary) ??
    sceneSpec.entities.find((e) => e.role !== "obstacle") ??
    sceneSpec.entities[0];
  const velocity = velocityAt(episode, primary, frame.step_index + 1);
  const state = {
    frame,
    mode,
    scale,
    trails,
    velocities,
    liveVelocity,
    primary,
    velocity,
    obstaclesVisible,
    cloudsVisible,
  };
  const current = useRef(state);
  current.current = state;
  const values = useMemo(
    () =>
      colorField
        ? (colorValues ?? series(episode, colorField, cumulative))
        : null,
    [episode, colorField, colorValues, cumulative],
  );
  const tracks = useRef(new Map<string, ReturnType<typeof sceneTrack>>());
  const seekRef = useRef(onSeek);
  seekRef.current = onSeek;
  const reset = useRef<() => void>(() => {});
  const [error, setError] = useState("");
  const [assetWarning, setAssetWarning] = useState("");
  useEffect(() => {
    const element = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setError("此浏览器无法启动 WebGL。曲线和逐步数据仍可查看。");
      return;
    }
    setError("");
    setAssetWarning("");
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    element.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#edf3f6");
    const camera = new THREE.PerspectiveCamera(48, 1, 0.01, 100000);
    camera.up.set(0, 0, 1);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    scene.add(new THREE.HemisphereLight(0xd4f4ff, 0x243249, 2.5));
    const light = new THREE.DirectionalLight(0xffffff, 3);
    light.position.set(30, -40, 80);
    scene.add(light);
    const bounds = new THREE.Box3();
    for (const f of episode.frames)
      for (const p of Object.values(f.entities))
        bounds.expandByPoint(new THREE.Vector3(...p.position));

    const obstacles = new THREE.Group(),
      clouds = new THREE.Group();
    scene.add(obstacles, clouds);
    const assets = sceneAssets(path, (name) =>
      setAssetWarning("资源加载失败 · " + name),
    );
    for (const spec of episode.header.scene.obstacles ?? []) {
      const object = assets.object({ ...spec, role: "obstacle" });
      setPose(object, spec);
      obstacles.add(object);
      bounds.expandByObject(object);
    }
    for (const spec of episode.header.scene.pointclouds ?? [])
      void assets.cloud(spec, clouds);
    const center = bounds.getCenter(new THREE.Vector3()),
      extent = Math.max(8, bounds.getSize(new THREE.Vector3()).length());
    const grid = new THREE.GridHelper(
      Math.ceil((extent * 2) / 10) * 10,
      40,
      0xa4b9c7,
      0xd3dfe7,
    );
    grid.rotation.x = Math.PI / 2;
    grid.position.set(center.x, center.y, -0.015);
    scene.add(grid);
    const axes = new THREE.AxesHelper(extent * 0.08);
    scene.add(axes);

    const entities = new Map<string, THREE.Group>();
    const paths = tracks.current;
    for (const spec of episode.header.scene.entities) {
      const group = assets.object(spec);
      entities.set(spec.id, group);
      if (spec.role === "obstacle") {
        obstacles.add(group);
      } else {
        scene.add(group);
        if (spec.shape !== "point") group.add(marker(spec));
        paths.set(spec.id, sceneTrack(scene, episode, spec));
      }
    }

    const vectors = sceneVectors(scene, episode, bounds);
    const { finalCenter, vectorExtent, largestModel } = vectors;
    let previousMode = "",
      previousPrimary = "",
      lastFollow: THREE.Vector3 | null = null;
    reset.current = () => {
      const { mode, primary, scale } = current.current;
      const aspect =
        Math.min(1, element.clientWidth / (element.clientHeight || 1)) || 1;
      const distance = extent / aspect;
      camera.position
        .copy(center)
        .add(
          new THREE.Vector3(distance * 0.75, -distance * 0.85, distance * 0.65),
        );
      controls.target.copy(center);
      axes.scale.setScalar(1);
      if (mode === "top")
        camera.position
          .copy(center)
          .add(new THREE.Vector3(0, -0.001, distance * 1.3));
      if (mode === "path") {
        const motionBounds = paths.get(primary.id)?.bounds ?? bounds;
        const motionCenter = motionBounds.getCenter(new THREE.Vector3());
        const motionExtent = Math.max(
          2,
          motionBounds.getSize(new THREE.Vector3()).length(),
        );
        axes.scale.setScalar(motionExtent / extent);
        camera.position
          .copy(motionCenter)
          .add(new THREE.Vector3(0, -0.001, (motionExtent * 1.3) / aspect));
        controls.target.copy(motionCenter);
      }
      if (mode === "terminal") {
        const distance =
          Math.max(vectorExtent, largestModel * scale * 2, 8) / aspect;
        camera.position
          .copy(finalCenter)
          .add(new THREE.Vector3(distance, -distance * 1.3, distance));
        controls.target.copy(finalCenter);
      }
      lastFollow = null;
    };
    const resize = new ResizeObserver(() => {
      const w = element.clientWidth,
        h = element.clientHeight;
      if (w && h) {
        renderer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }
    });
    resize.observe(element);
    const raycaster = new THREE.Raycaster();
    raycaster.params.Line = { threshold: extent * 0.006 };
    let pointerStart = [0, 0];
    const down = (event: PointerEvent) => {
      pointerStart = [event.clientX, event.clientY];
    };
    const up = (event: PointerEvent) => {
      if (
        Math.hypot(
          event.clientX - pointerStart[0],
          event.clientY - pointerStart[1],
        ) > 4 ||
        event.button !== 0
      )
        return;
      const rect = renderer.domElement.getBoundingClientRect();
      raycaster.setFromCamera(
        new THREE.Vector2(
          (2 * (event.clientX - rect.left)) / rect.width - 1,
          1 - (2 * (event.clientY - rect.top)) / rect.height,
        ),
        camera,
      );

      const targets = [...paths.values()]
        .flatMap((track) => [track.line, track.ghost])
        .filter((l) => l.visible);
      raycaster.params.Line!.threshold =
        camera.position.distanceTo(controls.target) * 0.006;
      const hit = raycaster.intersectObjects(targets, false)[0];
      if (hit?.index != null) {
        const i = Math.min(
          episode.frames.length - 1,
          Math.floor(hit.index / 2) + 1,
        );
        seekRef.current?.(episode.frames[i].t_ns / 1e9);
      }
    };
    renderer.domElement.addEventListener("pointerdown", down);
    renderer.domElement.addEventListener("pointerup", up);
    let raf = 0;

    const animate = () => {
      const data = current.current;
      if (
        data.mode !== previousMode ||
        (previousPrimary !== data.primary.id &&
          (data.mode === "path" || data.mode === "follow"))
      )
        reset.current();
      previousMode = data.mode;
      previousPrimary = data.primary.id;
      obstacles.visible = data.obstaclesVisible;
      clouds.visible = data.cloudsVisible;
      for (const [id, group] of entities) {
        const pose = data.frame.entities[id];
        setPose(group, pose);
        const track = paths.get(id);
        group.scale.set(...pose.scale).multiplyScalar(track ? data.scale : 1);
        track?.show(data.frame.step_index + 1, data.trails);
      }
      const selected = entities.get(data.primary.id)!;
      const p = selected.position;
      if (data.mode === "follow") {
        if (lastFollow) camera.position.add(p.clone().sub(lastFollow));
        else {
          const distance = Math.max(
            3,
            Math.max(...data.primary.size) * data.scale * 8,
          );
          camera.position
            .copy(p)
            .add(
              new THREE.Vector3(distance * 0.75, -distance, distance * 0.65),
            );
        }
        controls.target.copy(p);
        lastFollow = p.clone();
      } else lastFollow = null;
      controls.update();
      const count = String(vectors.update(data, selected, camera));
      if (element.dataset.velocityArrows !== count)
        element.dataset.velocityArrows = count;
      renderer.render(scene, camera);
      raf = requestAnimationFrame(animate);
    };
    animate();
    return () => {
      assets.abort();
      paths.clear();
      cancelAnimationFrame(raf);
      resize.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", down);
      renderer.domElement.removeEventListener("pointerup", up);
      disposeScene(scene);
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [episode, path]);
  useEffect(() => {
    for (const [id, track] of tracks.current)
      track.recolor(
        primary.id === id ? values : null,
        colorDomain[0],
        colorDomain[1],
        logColor,
        colorBounds,
      );
  }, [
    episode,
    path,
    values,
    colorDomain[0],
    colorDomain[1],
    primary.id,
    logColor,
    colorBounds,
  ]);
  useEffect(() => {
    reset.current();
  }, [resetKey]);
  const source =
    velocity.source === "recorded"
      ? "记录值"
      : velocity.source === "estimated"
        ? "差分估计"
        : "速度不可用";
  const speed =
    velocity.speed !== null ? velocity.speed.toFixed(2) + " m/s" : "";
  const components = velocity.vector?.map((n) => n.toFixed(2)).join(", ");
  const subject = primary.label ?? primary.id;
  const description = liveVelocity
    ? [subject, source, speed, components].join(" ")
    : "";
  return (
    <div
      className="scene-host"
      ref={host}
      data-testid="scene"
      role="img"
      aria-label={["三维轨迹回放", description, error, assetWarning]
        .filter(Boolean)
        .join(" · ")}
    >
      {error && <div className="scene-warning">{error}</div>}
      <div className="scene-readout">
        {assetWarning && <div className="asset-warning">{assetWarning}</div>}
        {liveVelocity && (
          <div className="scene-motion" data-testid="scene-velocity">
            <div>
              <strong>{subject}</strong>
              <span>{speed}</span>
              <span className="scene-source">{source}</span>
            </div>
            {components && <div>XYZ [{components}]</div>}
          </div>
        )}
      </div>
    </div>
  );
}
