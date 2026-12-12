// 並べ替えのパス（素の WebGL2 用）。左右の目の画像（1080×2160 のテクスチャ）を、今の描画先に並べ替えて出す。
import { UNIFORMS, weaveShader, weaveValues } from "./shader.js";

export function compileProgram(gl, vertex, fragment) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, `#version 300 es\n${source}`);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(program, s);
    gl.deleteShader(s);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  return program;
}

export class WeavePass {
  constructor(gl) {
    this.gl = gl;
    this.vao = gl.createVertexArray();
    this.program = compileProgram(gl, weaveShader.vertex, weaveShader.fragment);
    this.uniforms = Object.entries(UNIFORMS).map(([name, type]) => [name, type, gl.getUniformLocation(this.program, name)]);
  }

  /**
   * left, right は WebGLTexture（RGBA、下の行が先頭）。frame は driver.frame() の戻り値。
   * 目の画像が線形の色なら linear: true（sRGB に符号化してから並べる）。
   */
  draw({ left, right, frame, linear = false }) {
    const { gl } = this;
    const values = { ...weaveValues({ ...frame, linear }), tLeft: 0, tRight: 1 };
    gl.useProgram(this.program);
    for (const [name, type, location] of this.uniforms) {
      const v = values[name];
      if (v === undefined) continue;
      if (type === "v4") gl.uniform4fv(location, v);
      else gl.uniform1i(location, +v);
    }
    [left, right].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }
}
