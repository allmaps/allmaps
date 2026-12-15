/// Transform evaluation functions.
/// The JS side pre-solves transforms and passes weights; we only evaluate here.
///
/// The JS transformations are solved on translated points:
///
///   destination - destination_mid_point = f(source - source_mid_point)
///
/// so evaluating a transformation means translating the input by the source midpoint,
/// evaluating the weights, and translating the output back by the destination midpoint.
/// (Straight transformations are not solved on translated points: JS passes zero midpoints.)

enum TransformKind<'a> {
    Straight {
        tx: f64,
        ty: f64,
        scale: f64,
    },
    Helmert {
        w0: f64,
        w1: f64,
        w2: f64,
        w3: f64,
    },
    Polynomial1 {
        wx: [f64; 3],
        wy: [f64; 3],
    },
    Polynomial2 {
        wx: [f64; 6],
        wy: [f64; 6],
    },
    Polynomial3 {
        wx: [f64; 10],
        wy: [f64; 10],
    },
    Projective {
        // 3x3 matrix stored as [row0col0, row1col0, row2col0, row0col1, row1col1, row2col1, row0col2, row1col2, row2col2]
        m: [f64; 9],
    },
    ThinPlateSpline {
        n: usize,
        rbf_wx: &'a [f64],
        rbf_wy: &'a [f64],
        affine_wx: [f64; 3],
        affine_wy: [f64; 3],
        source_points: &'a [f64], // flattened translated source points [x,y,x,y,...]
    },
}

impl<'a> TransformKind<'a> {
    /// Evaluate the weights at a (translated) point.
    fn evaluate(&self, x: f64, y: f64) -> (f64, f64) {
        match self {
            TransformKind::Straight { tx, ty, scale } => (tx + scale * x, ty + scale * y),

            TransformKind::Helmert { w0, w1, w2, w3 } => {
                (w0 + w2 * x - w3 * y, w1 + w2 * y + w3 * x)
            }

            TransformKind::Polynomial1 { wx, wy } => {
                (wx[0] + wx[1] * x + wx[2] * y, wy[0] + wy[1] * x + wy[2] * y)
            }

            TransformKind::Polynomial2 { wx, wy } => {
                let rx =
                    wx[0] + wx[1] * x + wx[2] * y + wx[3] * x * x + wx[4] * y * y + wx[5] * x * y;
                let ry =
                    wy[0] + wy[1] * x + wy[2] * y + wy[3] * x * x + wy[4] * y * y + wy[5] * x * y;
                (rx, ry)
            }

            TransformKind::Polynomial3 { wx, wy } => {
                let rx = wx[0]
                    + wx[1] * x
                    + wx[2] * y
                    + wx[3] * x * x
                    + wx[4] * y * y
                    + wx[5] * x * y
                    + wx[6] * x * x * x
                    + wx[7] * y * y * y
                    + wx[8] * x * x * y
                    + wx[9] * x * y * y;
                let ry = wy[0]
                    + wy[1] * x
                    + wy[2] * y
                    + wy[3] * x * x
                    + wy[4] * y * y
                    + wy[5] * x * y
                    + wy[6] * x * x * x
                    + wy[7] * y * y * y
                    + wy[8] * x * x * y
                    + wy[9] * x * y * y;
                (rx, ry)
            }

            TransformKind::Projective { m } => {
                // m is 3x3 flattened column-major style matching the JS weightsArrays layout:
                // weightsArrays[col][row] => m[col*3 + row]
                // c = m[0*3+2]*x + m[1*3+2]*y + m[2*3+2]
                // num1 = m[0*3+0]*x + m[1*3+0]*y + m[2*3+0]
                // num2 = m[0*3+1]*x + m[1*3+1]*y + m[2*3+1]
                let c = m[2] * x + m[5] * y + m[8];
                let num1 = m[0] * x + m[3] * y + m[6];
                let num2 = m[1] * x + m[4] * y + m[7];
                (num1 / c, num2 / c)
            }

            TransformKind::ThinPlateSpline {
                n,
                rbf_wx,
                rbf_wy,
                affine_wx,
                affine_wy,
                source_points,
            } => {
                let mut rx = affine_wx[0] + affine_wx[1] * x + affine_wx[2] * y;
                let mut ry = affine_wy[0] + affine_wy[1] * x + affine_wy[2] * y;

                for i in 0..*n {
                    let sx = source_points[i * 2];
                    let sy = source_points[i * 2 + 1];
                    let dx = x - sx;
                    let dy = y - sy;
                    let r = (dx * dx + dy * dy).sqrt();
                    let kernel = if r == 0.0 { 0.0 } else { r * r * r.ln() };
                    rx += rbf_wx[i] * kernel;
                    ry += rbf_wy[i] * kernel;
                }

                (rx, ry)
            }
        }
    }

    fn parse(
        transform_type: &str,
        transform_args: &'a [f64],
        source_points: &'a [f64],
    ) -> TransformKind<'a> {
        match transform_type {
            "straight" => TransformKind::Straight {
                tx: transform_args[0],
                ty: transform_args[1],
                scale: transform_args[2],
            },
            "helmert" => TransformKind::Helmert {
                w0: transform_args[0],
                w1: transform_args[1],
                w2: transform_args[2],
                w3: transform_args[3],
            },
            "polynomial" | "polynomial1" => {
                let mut wx = [0.0; 3];
                let mut wy = [0.0; 3];
                wx.copy_from_slice(&transform_args[0..3]);
                wy.copy_from_slice(&transform_args[3..6]);
                TransformKind::Polynomial1 { wx, wy }
            }
            "polynomial2" => {
                let mut wx = [0.0; 6];
                let mut wy = [0.0; 6];
                wx.copy_from_slice(&transform_args[0..6]);
                wy.copy_from_slice(&transform_args[6..12]);
                TransformKind::Polynomial2 { wx, wy }
            }
            "polynomial3" => {
                let mut wx = [0.0; 10];
                let mut wy = [0.0; 10];
                wx.copy_from_slice(&transform_args[0..10]);
                wy.copy_from_slice(&transform_args[10..20]);
                TransformKind::Polynomial3 { wx, wy }
            }
            "projective" => {
                let mut m = [0.0; 9];
                m.copy_from_slice(&transform_args[0..9]);
                TransformKind::Projective { m }
            }
            "thinPlateSpline" => {
                let n = transform_args[0] as usize;
                let rbf_wx = &transform_args[1..1 + n];
                let rbf_wy = &transform_args[1 + n..1 + 2 * n];
                let mut affine_wx = [0.0; 3];
                let mut affine_wy = [0.0; 3];
                affine_wx.copy_from_slice(&transform_args[1 + 2 * n..1 + 2 * n + 3]);
                affine_wy.copy_from_slice(&transform_args[1 + 2 * n + 3..1 + 2 * n + 6]);
                TransformKind::ThinPlateSpline {
                    n,
                    rbf_wx,
                    rbf_wy,
                    affine_wx,
                    affine_wy,
                    source_points,
                }
            }
            _ => panic!("Unknown transform type: {}", transform_type),
        }
    }
}

/// A transformation: weights, plus the source and destination midpoints
/// of the translated points the weights were solved on.
pub struct Transform<'a> {
    kind: TransformKind<'a>,
    source_mid_point: (f64, f64),
    destination_mid_point: (f64, f64),
}

fn to_point(values: &[f64], name: &str) -> (f64, f64) {
    assert!(values.len() == 2, "{} must have exactly 2 values", name);
    (values[0], values[1])
}

impl<'a> Transform<'a> {
    /// Evaluate the transformation at a point in (untranslated) source space,
    /// returning a point in (untranslated) destination space.
    pub fn evaluate(&self, x: f64, y: f64) -> (f64, f64) {
        let (rx, ry) = self
            .kind
            .evaluate(x - self.source_mid_point.0, y - self.source_mid_point.1);
        (
            rx + self.destination_mid_point.0,
            ry + self.destination_mid_point.1,
        )
    }

    pub fn parse(
        transform_type: &str,
        transform_args: &'a [f64],
        source_points: &'a [f64],
        source_mid_point: &[f64],
        destination_mid_point: &[f64],
    ) -> Transform<'a> {
        Transform {
            kind: TransformKind::parse(transform_type, transform_args, source_points),
            source_mid_point: to_point(source_mid_point, "source_mid_point"),
            destination_mid_point: to_point(destination_mid_point, "destination_mid_point"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helmert_with_midpoints_matches_absolute_transform() {
        // Absolute Helmert: d = (10 + 2x - y, 20 + 2y + x)
        // With source midpoint (100, 200) and destination midpoint (1000, 2000),
        // the translated weights are [-990, -1480, 2, 1].
        let args = [-990.0, -1480.0, 2.0, 1.0];
        let transform = Transform::parse("helmert", &args, &[], &[100.0, 200.0], &[1000.0, 2000.0]);
        let (x, y) = transform.evaluate(150.0, 250.0);
        assert!((x - 60.0).abs() < 1e-9 && (y - 670.0).abs() < 1e-9);
    }

    #[test]
    fn straight_with_zero_midpoints_is_absolute() {
        let args = [5.0, 7.0, 2.0];
        let transform = Transform::parse("straight", &args, &[], &[0.0, 0.0], &[0.0, 0.0]);
        let (x, y) = transform.evaluate(10.0, 20.0);
        assert!((x - 25.0).abs() < 1e-9 && (y - 47.0).abs() < 1e-9);
    }
}
