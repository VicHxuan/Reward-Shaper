import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { PCDLoader } from "three/addons/loaders/PCDLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { XYZLoader } from "three/addons/loaders/XYZLoader.js";
import type { Episode, Pose, SceneEntity } from "./types";
import { entityColor } from "./velocity";

type Cloud = NonNullable<Episode["header"]["scene"]["pointclouds"]>[number];

export function setPose(
  object: THREE.Object3D,
  pose: Pick<Pose, "position" | "orientation">,
) {
  object.position.set(...pose.position);
  const [w, x, y, z] = pose.orientation;
  object.quaternion.set(x, y, z, w).normalize();
}

export function marker(spec: SceneEntity) {
  const point = new THREE.Points(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]),
    new THREE.PointsMaterial({
      color: entityColor(spec),
      size: 6,
      sizeAttenuation: false,
      depthTest: spec.role === "obstacle",
    }),
  );
  point.renderOrder = 4;
  return point;
}

function primitive(spec: SceneEntity) {
  const [x, y, z] = spec.size;
  if (spec.shape === "point") return marker(spec);
  let geometry: THREE.BufferGeometry;
  if (spec.orientation_available === false)
    geometry = new THREE.SphereGeometry(Math.max(x, y, z) / 2, 24, 16);
  else if (spec.shape === "sphere")
    geometry = new THREE.SphereGeometry(0.5, 24, 16).scale(x, y, z);
  else if (spec.shape === "cylinder")
    geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 32)
      .rotateX(Math.PI / 2)
      .scale(x, y, z);
  else if (spec.shape === "capsule")
    geometry = new THREE.CapsuleGeometry(x / 2, z - x, 8, 24).rotateX(
      Math.PI / 2,
    );
  else geometry = new THREE.BoxGeometry(x, y, z);
  return new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color: entityColor(spec),
      roughness: 0.65,
    }),
  );
}

function parsePoints(file: string, data: ArrayBuffer) {
  const extension = file.split(".").pop()?.toLowerCase();
  if (extension === "ply") return new PLYLoader().parse(data);
  if (extension === "pcd") {
    const points = new PCDLoader().parse(data);
    points.material.dispose();
    return points.geometry;
  }
  if (extension !== "xyz") throw new Error("Unsupported point format");
  // Three's XYZ parser is synchronous; @types/three still includes a callback.
  return new XYZLoader().parse(
    new TextDecoder().decode(data),
    () => {},
  ) as THREE.BufferGeometry;
}

export function pointCloud(spec: Cloud, data: ArrayBuffer) {
  const geometry = parsePoints(spec.file, data);
  // A PLY can contain indexed faces. Display every vertex once as a point.
  geometry.setIndex(null);
  const position = geometry.getAttribute("position");
  const colors = geometry.getAttribute("color");
  const vertexColors =
    !spec.color && colors?.count === position?.count && !!colors;
  let n = 0;
  for (let i = 0; i < (position?.count ?? 0); i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z))
      continue;
    if (i !== n) {
      position.setXYZ(n, x, y, z);
      if (vertexColors)
        colors.setXYZ(n, colors.getX(i), colors.getY(i), colors.getZ(i));
    }
    n++;
  }
  if (n === 0) {
    geometry.dispose();
    throw new Error("Empty point cloud");
  }
  // Compact unobserved samples, common in organized depth sensor data.
  if (n < position.count) {
    geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(position.array.subarray(0, 3 * n), 3),
    );
    if (vertexColors)
      geometry.setAttribute(
        "color",
        new THREE.BufferAttribute(colors.array.subarray(0, 3 * n), 3),
      );
    geometry.boundingSphere = null;
    geometry.boundingBox = null;
  }
  const cloud = new THREE.Points(
    geometry,
    new THREE.PointsMaterial({
      color: spec.color ?? (vertexColors ? "#ffffff" : "#526777"),
      size: spec.point_size,
      vertexColors,
    }),
  );
  cloud.scale.setScalar(spec.scale);
  setPose(cloud, spec);
  return cloud;
}

export function disposeScene(root: THREE.Object3D) {
  root.traverse((object) => {
    if (
      object instanceof THREE.Sprite ||
      object instanceof THREE.Mesh ||
      object instanceof THREE.Line ||
      object instanceof THREE.Points
    ) {
      if (!(object instanceof THREE.Sprite)) object.geometry.dispose();
      for (const material of Array.isArray(object.material)
        ? object.material
        : [object.material]) {
        for (const value of Object.values(material))
          if (value instanceof THREE.Texture) value.dispose();
        material.dispose();
      }
    }
  });
}

export function sceneAssets(path: string, warn: (name: string) => void) {
  const controller = new AbortController();
  const { signal } = controller;
  async function read(asset: string) {
    const response = await fetch(
      "/api/asset?" + new URLSearchParams({ episode: path, asset }),
      { signal },
    );
    if (!response.ok) throw new Error(response.statusText);
    return response.arrayBuffer();
  }

  async function model(
    file: string,
    group: THREE.Group,
    proxy: THREE.Object3D,
  ) {
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => {
      if (/^(data|blob):/i.test(url)) return url;
      throw new Error("GLB must be self-contained");
    });
    try {
      const data = await read(file);
      const model = await new GLTFLoader(manager).parseAsync(data, "");
      if (signal.aborted) return disposeScene(model.scene);
      proxy.visible = false;
      group.add(model.scene);
    } catch {
      if (!signal.aborted) warn(file);
    }
  }

  function object(spec: SceneEntity) {
    const group = new THREE.Group();
    const proxy = primitive(spec);
    group.add(proxy);
    if (spec.asset && spec.orientation_available !== false)
      void model(spec.asset, group, proxy);
    return group;
  }

  async function cloud(spec: Cloud, parent: THREE.Group) {
    try {
      const data = await read(spec.file);
      if (!signal.aborted) parent.add(pointCloud(spec, data));
    } catch {
      if (!signal.aborted) warn(spec.file);
    }
  }
  return { object, cloud, abort: () => controller.abort() };
}
