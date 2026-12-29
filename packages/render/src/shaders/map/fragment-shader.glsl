#version 300 es

precision highp float;
precision highp isampler2D;

uniform float u_animationProgress;

uniform float u_visibilityOpacity;
uniform float u_previousVisibilityOpacity;
uniform float u_applyMaskOpacity;
uniform float u_previousApplyMaskOpacity;

uniform float u_opacity;
uniform float u_saturation;

uniform bool u_removeColor;
uniform vec3 u_removeColorColor;
uniform float u_removeColorThreshold;
uniform float u_removeColorHardness;

uniform bool u_colorize;
uniform vec3 u_colorizeColor;

uniform bool u_renderGrid;
uniform vec4 u_renderGridColor;

uniform bool u_distortion;
uniform int u_distortionMeasure;
uniform vec4 u_distortionColor00;
uniform vec4 u_distortionColor01;
uniform vec4 u_distortionColor1;
uniform vec4 u_distortionColor2;
uniform vec4 u_distortionColor3;

uniform int u_scaleFactorForViewport;

uniform int u_textureSlotCount;

uniform lowp sampler2DArray u_cachedTilesTextureArray;
uniform highp sampler2D u_cachedTilesResourceOriginPointsAndSizesTexture;
uniform isampler2D u_cachedTilesScaleFactorsTexture;

uniform float u_debugTriangles;
uniform float u_debugTiles;

in vec2 v_resourceTrianglePoint;
in float v_trianglePointDistortion;
in float v_trianglePointIndex;
in vec4 v_trianglePointBarycentric;
flat in float v_trianglePointInside;

out vec4 color;

void main() {
  float resourceTrianglePointX = v_resourceTrianglePoint.x;
  float resourceTrianglePointY = v_resourceTrianglePoint.y;

  // Reading information on cached tiles from textures
  ivec3 cachedTilesTextureSize = textureSize(u_cachedTilesTextureArray, 0);
  // The texture array is allocated with headroom, so use the actual resident
  // tile count (not the allocated depth) to bound the loop.
  int textureSlotCount = u_textureSlotCount;

  // Setting references for the for loop
  int smallestScaleFactor;
  bool found = false;
  int foundIndex;

  // Prepare storage for the resulting cached tiles texture point that corresponds to the triangle point
  vec3 cachedTilesTexturePoint = vec3(0.0f, 0.0f, 0.0f);

  // Set the initial values
  vec4 initialColor = vec4(0.0f, 0.0f, 0.0f, 0.0f);
  color = initialColor;

  // Loop through all cached tiles
  for(int index = 0; index < textureSlotCount; index += 1) {

    // Read this tile's resource origin and size (x, y, width, height) in a
    // single fetch from the RGBA32F lookup texture.
    vec4 cachedTilesResourceOriginPointAndSize = texelFetch(u_cachedTilesResourceOriginPointsAndSizesTexture, ivec2(0, index), 0);
    float cachedTileResourceOriginPointX = cachedTilesResourceOriginPointAndSize.x;
    float cachedTileResourceOriginPointY = cachedTilesResourceOriginPointAndSize.y;
    float cachedTileDimensionWidth = cachedTilesResourceOriginPointAndSize.z;
    float cachedTileDimensionHeight = cachedTilesResourceOriginPointAndSize.w;

    // If the triangle point is inside the tile, consider to use the tile:
    if(resourceTrianglePointX >= cachedTileResourceOriginPointX &&
      resourceTrianglePointX < cachedTileResourceOriginPointX + cachedTileDimensionWidth &&
      resourceTrianglePointY >= cachedTileResourceOriginPointY &&
      resourceTrianglePointY < cachedTileResourceOriginPointY + cachedTileDimensionHeight) {

      // Only now that the tile contains the point, read its scale factor (most
      // tiles fail the containment test above, so this fetch is skipped for them).
      int cachedTileScaleFactor = texelFetch(u_cachedTilesScaleFactorsTexture, ivec2(0, index), 0).r;

      // If the smallest scale factor currently known is not set yet,
      // or if the scale factor of this tile is smaller (more detailed) then the scale factor currently known
      // update the smallest scale factor
      // and compute the cached tiles texture point that corresponds to the triangle point
      // Note: we can safely take the most detailed tile, since the depth is limited when we gather texture tiles
      if(!(smallestScaleFactor > 0) || cachedTileScaleFactor <= smallestScaleFactor) {
        smallestScaleFactor = cachedTileScaleFactor;
        found = true;
        foundIndex = index;

        float cachedTilePointX = (resourceTrianglePointX - cachedTileResourceOriginPointX) / float(cachedTileScaleFactor);
        float cachedTilePointY = (resourceTrianglePointY - cachedTileResourceOriginPointY) / float(cachedTileScaleFactor);

        float cachedTilesTexturePointX = cachedTilePointX / float(cachedTilesTextureSize.x);
        float cachedTilesTexturePointY = cachedTilePointY / float(cachedTilesTextureSize.y);

        cachedTilesTexturePoint = vec3(cachedTilesTexturePointX, cachedTilesTexturePointY, index);
      }

      // Early exit: once we hold a tile at least as detailed as the viewport's
      // ideal scale factor, no remaining tile can improve the result — a coarser
      // one is worse, a finer one would only supersample — so stop scanning.
      // When only coarser (fallback) tiles are available we keep scanning, as
      // before, to find the least-coarse one.
      if(smallestScaleFactor > 0 && smallestScaleFactor <= u_scaleFactorForViewport) {
        break;
      }
    }
  }

  if(found == true) {
    // Read color of the point at its chached tiles texture point coordinates in the cached tiles texture array
    color = texture(u_cachedTilesTextureArray, cachedTilesTexturePoint);

    #include post.frag;
    #include distortion.frag;
    #include debug.frag;
  }
}
