export const vertexShader = `
attribute vec2 a_position;
uniform mat4 u_matrix;
uniform vec3 u_tile;
uniform vec3 u_texture;
varying vec2 v_uv;
void main() {
  v_uv = u_texture.xy + a_position * u_texture.z;
  gl_Position = u_matrix * vec4(u_tile.xy + a_position * u_tile.z, 0.0, 1.0);
}
`

export const fragmentShader = `
precision highp float;
uniform sampler2D u_dem;
uniform vec2 u_range;
uniform vec3 u_stops[6];
uniform float u_stopCount;
uniform vec4 u_zero;
uniform int u_mode;
uniform float u_meters;
uniform float u_contourInterval;
uniform float u_pixelStep;
varying vec2 v_uv;

float heightAt(vec2 uv) {
  vec3 rgb = texture2D(u_dem, clamp(uv, vec2(0.5 / 256.0), vec2(255.5 / 256.0))).rgb * 255.0;
  return dot(rgb, vec3(256.0, 1.0, 1.0 / 256.0)) - 32768.0;
}

float smoothHeight(vec2 uv) {
  vec2 pixel = uv * 256.0 - 0.5;
  vec2 start = (floor(pixel) + 0.5) / 256.0;
  vec2 amount = fract(pixel);
  return mix(
    mix(heightAt(start), heightAt(start + vec2(1.0 / 256.0, 0.0)), amount.x),
    mix(heightAt(start + vec2(0.0, 1.0 / 256.0)), heightAt(start + vec2(1.0 / 256.0)), amount.x),
    amount.y
  );
}

vec3 palette(float value) {
  float position = clamp(value, 0.0, 1.0) * (u_stopCount - 1.0);
  if (position < 1.0) return mix(u_stops[0], u_stops[1], position);
  if (position < 2.0) return mix(u_stops[1], u_stops[2], position - 1.0);
  if (position < 3.0) return mix(u_stops[2], u_stops[3], position - 2.0);
  if (position < 4.0) return mix(u_stops[3], u_stops[4], position - 3.0);
  return mix(u_stops[4], u_stops[5], position - 4.0);
}

void main() {
  float elevation = max(0.0, smoothHeight(v_uv));
  float value = (elevation - u_range.x) / max(1.0, u_range.y - u_range.x);
  float shade = 1.0;
  if (u_mode != 0) {
    vec2 step = vec2(1.0 / 256.0, 0.0);
    float gx = (heightAt(v_uv + step.xy) - heightAt(v_uv - step.xy)) / (2.0 * u_meters);
    float gy = (heightAt(v_uv + step.yx) - heightAt(v_uv - step.yx)) / (2.0 * u_meters);
    float slope = atan(length(vec2(gx, gy)));
    float aspect = gx == 0.0 && gy == 0.0 ? 0.0 : atan(gy, -gx);
    shade = clamp((sin(0.785398) * cos(slope) +
      cos(0.785398) * sin(slope) * cos(5.497787 - aspect) + 0.25) / 1.25, 0.0, 1.0);
    if (u_mode == 3) value = degrees(slope) / 60.0;
    if (u_mode == 4) value = mod(degrees(aspect) + 360.0, 360.0) / 360.0;
  }
  vec3 color = palette(value);
  if (u_mode == 1) color = vec3(shade);
  if ((u_mode == 0 || u_mode == 2) && elevation <= 0.0 && u_zero.a > 0.0) color = u_zero.rgb;
  else if (u_mode == 2) color = min(vec3(1.0), color * (0.35 + shade * 0.75));
  if (u_contourInterval > 0.0 && elevation > 0.0) {
    float width = (abs(smoothHeight(v_uv + vec2(u_pixelStep, 0.0)) - elevation) +
      abs(smoothHeight(v_uv + vec2(0.0, u_pixelStep)) - elevation)) / u_contourInterval;
    float distanceToLine = abs(fract(elevation / u_contourInterval + 0.5) - 0.5);
    // Spread subpixel lines across neighboring pixels while preserving their weight.
    float line = smoothstep(0.00001, 0.0001, width) *
      (1.0 - smoothstep(0.0, max(0.00001, width * 1.25), distanceToLine)) *
      (1.0 - smoothstep(0.2, 0.6, width));
    color = mix(color, vec3(0.08, 0.07, 0.05), line * (0.65 * 0.55 / 1.25));
  }
  float alpha = 0.84;
  gl_FragColor = vec4(color * alpha, alpha);
}
`
