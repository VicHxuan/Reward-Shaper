import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { entityColor, terminalVelocity } from "./velocity";
import { series } from "./types";
import { Plot } from "./Plot";
import type { Episode, Frame, SceneEntity } from "./types";

function fallback(entity: SceneEntity) {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({
    color: entityColor(entity),
    roughness: 0.55,
    metalness: 0.2,
  });
  function box(x: number, y: number, z: number) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(x, y, z), material);
    group.add(mesh);
    return mesh;
  }
  const [x, y, z] = entity.size;
  if (entity.shape === "sphere")
    group.add(
      new THREE.Mesh(new THREE.SphereGeometry(x / 2, 24, 16), material),
    );
  else if (entity.shape === "drone") {
    box(x * 0.5, y * 0.24, z);
    const a = box(x, y * 0.08, z * 0.35);
    a.rotation.z = Math.PI / 4;
    const b = box(x, y * 0.08, z * 0.35);
    b.rotation.z = -Math.PI / 4;
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        const rotor = new THREE.Mesh(
          new THREE.CylinderGeometry(x * 0.17, x * 0.17, z * 0.1, 24),
          material,
        );
        rotor.rotation.x = Math.PI / 2;
        rotor.position.set(sx * x * 0.32, sy * y * 0.32, z * 0.4);
        group.add(rotor);
      }
  } else if (entity.shape === "plane") {
    box(x, y * 0.1, z);
    box(x * 0.22, y, z * 0.25);
    const tail = box(x * 0.18, y * 0.35, z * 0.3);
    tail.position.x = -x * 0.4;
  } else box(x, y, z);
  return group;
}

type Props = {
  episode: Episode;
  frame: Frame;
  path: string;
  mode: string;
  scale: number;
  trails: boolean;
  resetKey: number;
  velocities: boolean;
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
  colorField = "",
  cumulative = false,
  colorDomain = [-1, 1],
  onSeek,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const current = useRef({ frame, mode, scale, trails, velocities });
  current.current = { frame, mode, scale, trails, velocities };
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
    const motionBounds = new THREE.Box3();
    for (const spec of episode.header.scene.entities) {
      const first = new THREE.Vector3(
        ...episode.frames[0].entities[spec.id].position,
      );
      if (
        episode.frames.some(
          (f) =>
            first.distanceToSquared(
              new THREE.Vector3(...f.entities[spec.id].position),
            ) > 1e-8,
        )
      ) {
        for (const f of episode.frames)
          motionBounds.expandByPoint(
            new THREE.Vector3(...f.entities[spec.id].position),
          );
      }
    }
    if (motionBounds.isEmpty()) motionBounds.copy(bounds);
    const motionCenter = motionBounds.getCenter(new THREE.Vector3());
    const motionExtent = Math.max(
      2,
      motionBounds.getSize(new THREE.Vector3()).length(),
    );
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
    const entities = new Map<string, THREE.Group>(),
      lines = new Map<string, THREE.Line>();
    let disposed = false;
    for (const spec of episode.header.scene.entities) {
      const group = new THREE.Group(),
        proxy = fallback(spec);
      group.add(proxy);
      scene.add(group);
      entities.set(spec.id, group);
      const marker = new THREE.Points(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]),
        new THREE.PointsMaterial({
          color: entityColor(spec),
          size: 6,
          sizeAttenuation: false,
          depthTest: false,
        }),
      );
      scene.add(marker);
      group.userData.marker = marker;
      if (spec.asset)
        new GLTFLoader().load(
          `/api/asset?episode=${encodeURIComponent(path)}&asset=${encodeURIComponent(spec.asset)}`,
          (gltf) => {
            if (disposed) {
              gltf.scene.traverse((o) => {
                if (o instanceof THREE.Mesh) {
                  o.geometry.dispose();
                  const m = Array.isArray(o.material)
                    ? o.material
                    : [o.material];
                  m.forEach((x) => x.dispose());
                }
              });
              return;
            }
            // GLB models use the documented local +X forward / +Z up convention.
            proxy.visible = false;
            group.add(gltf.scene);
          },
          undefined,
          () => {
            if (!disposed) setAssetWarning("部分模型不可用，已使用基础几何体");
          },
        );
      const values = colorField ? series(episode, colorField, cumulative) : [];
      const vertices: number[] = [],
        shades: number[] = [];
      for (let i = 1; i < episode.frames.length; i++) {
        vertices.push(
          ...episode.frames[i - 1].entities[spec.id].position,
          ...episode.frames[i].entities[spec.id].position,
        );
        const value = values[i];
        const color = new THREE.Color(entityColor(spec));
        if (colorField) {
          color.set(value == null ? "#89949b" : "#e6ecef");
          if (value != null)
            color.lerp(
              new THREE.Color(value < 0 ? "#a52b39" : "#007d83"),
              Math.min(
                1,
                Math.abs(value) /
                  (value < 0 ? Math.abs(colorDomain[0]) : colorDomain[1]),
              ),
            );
        }
        shades.push(color.r, color.g, color.b, color.r, color.g, color.b);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(vertices, 3),
      );
      geometry.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(shades, 3),
      );
      const ghost = new THREE.LineSegments(
        geometry.clone(),
        new THREE.LineBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: colorField ? 0.6 : 0.12,
        }),
      );
      const line = new THREE.LineSegments(
        geometry,
        new THREE.LineBasicMaterial({ vertexColors: true }),
      );
      const samples = new THREE.Points(
        geometry.clone(),
        new THREE.PointsMaterial({
          vertexColors: true,
          size: 3,
          sizeAttenuation: false,
        }),
      );
      samples.visible = !!colorField;
      group.userData.samples = samples;
      scene.add(ghost, line, samples);
      lines.set(spec.id, line);
      group.userData.ghost = ghost;
    }
    const last = episode.frames.at(-1)!;
    const finalBounds = new THREE.Box3();
    for (const pose of Object.values(last.entities))
      finalBounds.expandByPoint(new THREE.Vector3(...pose.position));
    const finalExtent = Math.max(
      6,
      finalBounds.getSize(new THREE.Vector3()).length(),
    );
    const finalVelocities = episode.header.scene.entities.map((spec) => ({
      spec,
      ...terminalVelocity(episode, spec),
    }));
    const maxSpeed = Math.max(1, ...finalVelocities.map((v) => v.speed ?? 0));
    const largestModel = Math.max(
      ...episode.header.scene.entities.map((spec) => Math.max(...spec.size)),
    );
    const arrowScale =
      (Math.max(finalExtent, largestModel * 2) * 2.5) / maxSpeed;
    const arrows: THREE.Group[] = [];
    for (const [velocityIndex, v] of finalVelocities.entries()) {
      if (!v.direction || !v.speed) continue;
      const length = v.speed * arrowScale;
      const origin = new THREE.Vector3(...last.entities[v.spec.id].position);
      const direction = new THREE.Vector3(...v.direction);
      const end = origin.clone().addScaledVector(direction, length);
      finalBounds.expandByPoint(end);
      const visual = new THREE.Group();
      const headLength = Math.min(length * 0.25, finalExtent * 0.22);
      const shaftLength = length - headLength;
      const arrow = new THREE.ArrowHelper(
        new THREE.Vector3(...v.direction),
        new THREE.Vector3(...last.entities[v.spec.id].position),
        length,
        entityColor(v.spec),
        headLength,
        Math.min(length * 0.15, finalExtent * 0.12),
      );
      for (const part of [arrow.line, arrow.cone]) {
        const material = part.material as THREE.Material;
        material.depthTest = false;
        part.renderOrder = 10;
      }
      // A world-space shaft remains visible where WebGL line widths are fixed at 1 px.
      arrow.line.visible = false;
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(
          finalExtent * 0.02,
          finalExtent * 0.02,
          shaftLength,
          8,
        ),
        new THREE.MeshBasicMaterial({
          color: entityColor(v.spec),
          depthTest: false,
        }),
      );
      shaft.position.copy(origin).addScaledVector(direction, shaftLength / 2);
      shaft.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        direction,
      );
      shaft.renderOrder = 10;
      const labelCanvas = document.createElement("canvas");
      labelCanvas.width = 384;
      labelCanvas.height = 96;
      const ctx = labelCanvas.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 384, 96);
      ctx.fillStyle = entityColor(v.spec);
      ctx.font = "600 40px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        `${v.spec.label ?? v.spec.id} ${v.speed.toFixed(1)} m/s`,
        192,
        48,
        368,
      );
      const labelTexture = new THREE.CanvasTexture(labelCanvas);
      labelTexture.colorSpace = THREE.SRGBColorSpace;
      const label = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: labelTexture,
          toneMapped: false,
          depthTest: false,
          sizeAttenuation: false,
        }),
      );
      label.position.copy(end);
      label.center.set(0.5, velocityIndex % 2 === 0 ? -1 : 2);
      label.scale.set(0.28, 0.07, 1);
      label.renderOrder = 11;
      visual.add(shaft, arrow, label);
      scene.add(visual);
      arrows.push(visual);
    }
    const finalCenter = finalBounds.getCenter(new THREE.Vector3());
    const vectorExtent =
      finalBounds.getSize(new THREE.Vector3()).length() * 1.15;
    let previousMode = "",
      lastFollow: THREE.Vector3 | null = null;
    reset.current = () => {
      camera.position
        .copy(center)
        .add(new THREE.Vector3(extent * 0.7, -extent * 0.8, extent * 0.6));
      controls.target.copy(center);
      if (current.current.mode === "top")
        camera.position
          .copy(center)
          .add(new THREE.Vector3(0, -0.001, extent * 1.2));
      axes.scale.setScalar(
        current.current.mode === "path" ? motionExtent / extent : 1,
      );
      if (current.current.mode === "path") {
        camera.position
          .copy(motionCenter)
          .add(new THREE.Vector3(0, -0.001, motionExtent * 1.3));
        controls.target.copy(motionCenter);
      }
      if (current.current.mode === "terminal") {
        const distance = Math.max(
          vectorExtent,
          largestModel * current.current.scale * 2,
          8,
        );
        camera.position
          .copy(finalCenter)
          .add(new THREE.Vector3(distance, -distance * 1.3, distance));
        controls.target.copy(finalCenter);
      }
      lastFollow = null;
    };
    reset.current();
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
      const targets = [
        ...lines.values(),
        ...[...entities.values()].map((g) => g.userData.ghost as THREE.Line),
      ].filter((l) => l.visible);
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
      for (const arrow of arrows)
        arrow.visible = data.velocities && data.frame.t_ns === last.t_ns;
      element.dataset.velocityArrows = String(
        arrows.filter((arrow) => arrow.visible).length,
      );
      if (data.mode !== previousMode) {
        reset.current();
        if (data.mode === "top") {
          camera.position
            .copy(center)
            .add(new THREE.Vector3(0, -0.001, extent * 1.2));
        }
        previousMode = data.mode;
      }
      for (const [id, group] of entities) {
        const pose = data.frame.entities[id];
        group.position.set(...pose.position);
        (group.userData.marker as THREE.Points).position.copy(group.position);
        const [w, x, y, z] = pose.orientation;
        group.quaternion.set(x, y, z, w);
        group.scale.set(...pose.scale).multiplyScalar(data.scale);
        lines
          .get(id)!
          .geometry.setDrawRange(0, (data.frame.step_index + 1) * 2);
        lines.get(id)!.visible = data.trails;
        const samples = group.userData.samples as THREE.Points;
        samples.visible = data.trails && !!colorField;
        samples.geometry.setDrawRange(0, (data.frame.step_index + 1) * 2);
        (group.userData.ghost as THREE.Line).visible = data.trails;
      }
      if (data.mode === "follow") {
        const p = new THREE.Vector3(
          ...data.frame.entities[episode.header.scene.entities[0].id].position,
        );
        if (lastFollow) camera.position.add(p.clone().sub(lastFollow));
        else {
          const spec = episode.header.scene.entities[0];
          const distance = Math.max(3, Math.max(...spec.size) * data.scale * 8);
          camera.position
            .copy(p)
            .add(
              new THREE.Vector3(distance * 0.75, -distance, distance * 0.65),
            );
        }
        controls.target.copy(p);
        lastFollow = p;
      } else lastFollow = null;
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(animate);
    };
    animate();
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      resize.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", down);
      renderer.domElement.removeEventListener("pointerup", up);
      scene.traverse((o) => {
        if (o instanceof THREE.Sprite) {
          o.material.map?.dispose();
          o.material.dispose();
        }
        if (
          o instanceof THREE.Mesh ||
          o instanceof THREE.Line ||
          o instanceof THREE.Points
        ) {
          o.geometry.dispose();
          const m = Array.isArray(o.material) ? o.material : [o.material];
          m.forEach((x) => x.dispose());
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [episode, path, colorField, cumulative, colorDomain[0], colorDomain[1]]);
  useEffect(() => {
    reset.current();
  }, [resetKey]);
  return (
    <div
      className="scene-host"
      ref={host}
      data-testid="scene"
      role="img"
      aria-label="三维轨迹回放；末帧速度的数值和方向见下方终点速度区"
    >
      {error && <div className="scene-warning">{error}</div>}
      {assetWarning && <div className="asset-warning">{assetWarning}</div>}
    </div>
  );
}
