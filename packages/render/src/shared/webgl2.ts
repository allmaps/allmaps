export function createShader(
  gl: WebGL2RenderingContext,
  type:
    | WebGLRenderingContextBase['VERTEX_SHADER']
    | WebGLRenderingContextBase['FRAGMENT_SHADER'],
  source: string
): WebGLShader {
  // TODO: are all unneeded webgl objects properly deleted?

  const shader = gl.createShader(type)
  if (shader) {
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    const success = gl.getShaderParameter(shader, gl.COMPILE_STATUS)
    if (success) {
      return shader
    } else {
      const message = gl.getShaderInfoLog(shader)
      gl.deleteShader(shader)
      throw new Error('Failed to compile shader: ' + message)
    }
  } else {
    throw new Error('Failed to create shader')
  }
}

export function createBuffer(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  data: Float32Array,
  size: number,
  name: string,
  existing?: WebGLBuffer
): WebGLBuffer {
  const buffer = existing ?? gl.createBuffer()

  if (!buffer) {
    throw new Error('Failed to create buffer')
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW) // rewritten on every update

  const type = gl.FLOAT
  const normalize = false
  const stride = 0
  const offset = 0

  const positionAttributeLocation = gl.getAttribLocation(program, name)
  if (positionAttributeLocation === -1) {
    // Otherwise a silent INVALID_VALUE
    throw new Error(`Attribute ${name} not found`)
  }
  gl.vertexAttribPointer(
    positionAttributeLocation,
    size,
    type,
    normalize,
    stride,
    offset
  )
  gl.enableVertexAttribArray(positionAttributeLocation)

  return buffer
}

export function createProgram(
  gl: WebGL2RenderingContext,
  vertexShader: WebGLShader,
  fragmentShader: WebGLShader
): WebGLProgram {
  // TODO: are all unneeded webgl objects properly deleted?

  const program = gl.createProgram()
  if (program) {
    gl.attachShader(program, vertexShader)
    gl.attachShader(program, fragmentShader)
    gl.linkProgram(program)
    const success = gl.getProgramParameter(program, gl.LINK_STATUS)
    if (success) {
      return program
    } else {
      const message = gl.getProgramInfoLog(program)
      gl.deleteProgram(program)
      throw new Error('Failed to link program: ' + message)
    }
  } else {
    throw new Error('Failed to create program')
  }
}

export function createProgramFromSources(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string
): WebGLProgram {
  const vertexShader = createShader(gl, gl.VERTEX_SHADER, vertexSource)
  let fragmentShader: WebGLShader | undefined
  try {
    fragmentShader = createShader(gl, gl.FRAGMENT_SHADER, fragmentSource)
    return createProgram(gl, vertexShader, fragmentShader)
  } finally {
    // Safe once linked: the program keeps what it needs
    gl.deleteShader(vertexShader)
    if (fragmentShader) {
      gl.deleteShader(fragmentShader)
    }
  }
}
