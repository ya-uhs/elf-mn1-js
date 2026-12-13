use super::with;
use elf_mn1_sdk::display::{LEFT, PORTRAIT};

const ROW: usize = PORTRAIT[0] as usize * 4;

/// パネルの y 行目（上から）の、左目の割合（RGB、f32 × 3 × 1080）を SDK の CPU 版で求める
#[unsafe(no_mangle)]
pub extern "C" fn weights_row(y: u32) -> i32 {
    with(|s| {
        let Some(frame) = s.view else { return 0 };
        let row: Vec<f32> = (0..PORTRAIT[0])
            .flat_map(|x| frame.optics.weights(LEFT + x, y).unwrap_or([f32::NAN; 3]))
            .collect();
        s.put_f32(row)
    })
}

/// y 行目の左右の画（RGBA8、バッファの先頭から左・右の順）を SDK の CPU 版で合成し、
/// 続き（3 本目）に RGBA8 で書く
#[unsafe(no_mangle)]
pub extern "C" fn composite_row(y: u32) -> i32 {
    with(|s| {
        let Some(frame) = s.view else { return 0 };
        let (input, output) = s.buffer.split_at_mut(ROW * 2);
        let (left, right) = input.split_at(ROW);
        let rgb = |p: &[u8]| [p[0], p[1], p[2]].map(|v| f32::from(v) / 255.0);
        let pairs = left.chunks_exact(4).zip(right.chunks_exact(4));
        for (x, ((l, r), out)) in pairs.zip(output.chunks_exact_mut(4)).enumerate() {
            let c = frame.optics.composite(LEFT + x as u32, y, rgb(l), rgb(r));
            for (o, v) in out.iter_mut().zip(c) {
                *o = (v * 255.0).round() as u8;
            }
            out[3] = 255;
        }
        ROW as i32
    })
}
