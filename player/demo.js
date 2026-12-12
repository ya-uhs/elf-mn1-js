// 何も開いていない間の土星。視点は追従中の目か、プレビューでのマウスにだけ連動させる。
import { PANEL_MM, compileProgram, fullscreenVertex } from "elf-mn1-js";
import { demoFragment } from "./demo-shader.js";

export class Demo {
  constructor(gl) {
    this.gl = gl;
    this.program = compileProgram(gl, fullscreenVertex, demoFragment);
    this.vao = gl.createVertexArray();
    for (const key of ["eye", "panel", "pixels", "time"]) this[key] = gl.getUniformLocation(this.program, key);
  }

  draw(targets, width, height, { view, onPanel }, pointer, seconds) {
    const gl = this.gl;
    const mouse = !onPanel && !view.tracked && pointer;
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, width, height);
    gl.uniform2f(this.panel, PANEL_MM.w, PANEL_MM.h);
    gl.uniform2f(this.pixels, width, height);
    gl.uniform1f(this.time, seconds);
    targets.forEach((target, i) => {
      const eye = view.eyes[i];
      gl.uniform3f(this.eye, eye.x + (mouse ? pointer.x * 100 : 0), eye.y + (mouse ? pointer.y * 65 : 0), eye.z);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
}
