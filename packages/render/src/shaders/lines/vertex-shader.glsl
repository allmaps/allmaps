#version 300 es

precision highp float;

uniform mat4 u_renderAffineTransform;
uniform mat4 u_viewportToClipAffineTransform;
uniform mat4 u_clipToViewportAffineTransform;
uniform float u_animationProgress;

in vec2 a_clipPoint;
in vec2 a_clipOtherPoint;
in vec2 a_clipPreviousPoint;
in vec2 a_clipPreviousOtherPoint;
in float a_isOtherPoint;
in float a_normalSign;
in float a_viewportSize;
in vec4 a_color;
in float a_viewportBorderSize;
in vec4 a_borderColor;

out float v_viewportLineLength;
out vec2 v_linePoint;
out float v_viewportSize;
out vec4 v_color;
out float v_viewportBorderSize;
out vec4 v_borderColor;
out float v_viewportFeatherSize;
out float v_viewportTotalSize;

// Clip both endpoint orders identically, before expanding the segment to a quad.
bool clipSegment(inout vec4 a, inout vec4 b, vec4 plane) {
  float da = dot(plane, a);
  float db = dot(plane, b);
  if (da < 0.0 && db < 0.0) return false;
  if (da < 0.0) a = mix(a, b, da / (da - db));
  else if (db < 0.0) b = mix(b, a, db / (db - da));
  return true;
}

void main() {
  vec2 clipPoint = mix(a_clipPreviousPoint, a_clipPoint, u_animationProgress);
  vec2 clipOtherPoint = mix(a_clipPreviousOtherPoint, a_clipOtherPoint, u_animationProgress);

  vec4 start = u_renderAffineTransform * vec4(clipPoint, 0.0, 1.0);
  vec4 end = u_renderAffineTransform * vec4(clipOtherPoint, 0.0, 1.0);

  // A point behind the camera reverses direction after perspective division.
  // Clip crossing lines just outside the viewport to keep round caps offscreen.
  if (start.w <= 0.0 || end.w <= 0.0) {
    float radius = (a_viewportSize + a_viewportBorderSize + 1.0) / 2.0;
    vec2 edge = 1.0 + radius * abs(vec2(u_viewportToClipAffineTransform[0][0], u_viewportToClipAffineTransform[1][1]));
    if (max(start.w, end.w) <= 0.0 ||
        !clipSegment(start, end, vec4(1, 0, 0, edge.x)) ||
        !clipSegment(start, end, vec4(-1, 0, 0, edge.x)) ||
        !clipSegment(start, end, vec4(0, 1, 0, edge.y)) ||
        !clipSegment(start, end, vec4(0, -1, 0, edge.y)) ||
        min(start.w, end.w) <= 0.0) {
      gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
      return;
    }
  }

  // Measure the line in screen pixels after the perspective divide.
  vec2 viewportPoint = (u_clipToViewportAffineTransform * start).xy / start.w;
  vec2 viewportOtherPoint = (u_clipToViewportAffineTransform * end).xy / end.w;

  vec2 viewportLine = vec2(viewportOtherPoint.x-viewportPoint.x, viewportOtherPoint.y-viewportPoint.y);
  vec2 viewportNormalizedLine = normalize(viewportLine);
  vec2 viewportNormalizedLineNormal = vec2(viewportNormalizedLine.y, -viewportNormalizedLine.x);
  v_viewportLineLength = length(viewportLine);

  v_viewportFeatherSize = 1.0;

  v_viewportTotalSize = a_viewportSize + a_viewportBorderSize + v_viewportFeatherSize;
  float lineX = -1.0 * v_viewportTotalSize / 2.0 + a_isOtherPoint * (v_viewportLineLength + 2.0 * (v_viewportTotalSize / 2.0));
  float lineY = a_normalSign * v_viewportTotalSize / 2.0;
  v_linePoint = vec2(lineX, lineY);
  // The border is centered on the edge of a line with diameter = size
  // so adding half a border left and half a border right
  // results in adding a full border to the total size.
  // Also adding half an outside feather left and half an outside feather right,
  // which also serves as minimal size.
  // Note: there seems to be a maximum size of 512? Could be due to graphics card (or Float32Array)?

  v_viewportSize = a_viewportSize;
  v_color = a_color;
  v_viewportBorderSize = a_viewportBorderSize;
  v_borderColor = a_borderColor;

  gl_Position =  u_viewportToClipAffineTransform * vec4(viewportPoint + lineX * viewportNormalizedLine + lineY * viewportNormalizedLineNormal, 0, 1);
}
