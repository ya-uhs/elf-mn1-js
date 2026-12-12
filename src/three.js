// 並べ替えのパス（three.js 用）と、視点をカメラに入れる補助。
// three.js はこのパッケージの依存に入れず、使う側のものを受け取る（2 つ読み込まれるのを避けるため）。
import { UNIFORMS, weaveShader, weaveValues } from "./shader.js";

export class ThreeWeave {
  constructor(THREE, renderer) {
    this.renderer = renderer;
    const initial = { s: () => null, i: () => 0, b: () => false, v4: () => Array.from({ length: 6 }, () => new THREE.Vector4()) };
    this.uniforms = Object.fromEntries(Object.entries(UNIFORMS).map(([name, type]) => [name, { value: initial[type]() }]));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(9), 3));   // 位置は頂点番号から作る
    this.mesh = new THREE.Mesh(geometry, new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: weaveShader.vertex, fragmentShader: weaveShader.fragment, uniforms: this.uniforms, depthTest: false, depthWrite: false,
    }));
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.mesh);
    this.camera = new THREE.Camera();
  }

  /** left, right は THREE.Texture（描画先のテクスチャなど）。three.js の描画先は線形の色なので、既定で sRGB に符号化する */
  draw({ left, right, frame, linear = true }) {
    const u = this.uniforms;
    for (const [k, v] of Object.entries(weaveValues({ ...frame, linear }))) {
      if (k === "lens") u.lens.value.forEach((x, i) => x.fromArray(v, i * 4)); else u[k].value = v;
    }
    u.tLeft.value = left; u.tRight.value = right;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);
  }
}

/** 左右どちらか（i = 0, 1）の目の位置と射影を THREE.Camera に入れる。シーンの単位は mm、パネルは z=0 */
export function placeCamera(camera, view, i) {
  const e = view.eyes[i];
  camera.matrixAutoUpdate = camera.matrixWorldAutoUpdate = false;
  camera.projectionMatrix.fromArray(view.projections[i]);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  camera.matrixWorld.makeTranslation(e.x, e.y, e.z);
  camera.matrixWorldInverse.makeTranslation(-e.x, -e.y, -e.z);
}
