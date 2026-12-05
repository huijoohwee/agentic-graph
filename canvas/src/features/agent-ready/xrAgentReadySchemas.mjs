const XR_PHYSICS_CONTROL_FIELDS = Object.freeze({
  subjectId: { type: 'string', minLength: 1, maxLength: 160, pattern: '\\S' },
  bodyMode: { type: 'string', enum: ['static', 'dynamic', 'kinematic', 'trigger'] },
  massKg: { type: 'number', minimum: 0.001, maximum: 10000 },
  friction: { type: 'number', minimum: 0, maximum: 1 },
  restitution: { type: 'number', minimum: 0, maximum: 1 },
  linearDamping: { type: 'number', minimum: 0, maximum: 20 },
  collisionGroup: { type: 'integer', minimum: 1, maximum: 65535 },
  collisionMask: { type: 'integer', minimum: 0, maximum: 65535 },
  gravity: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number', minimum: -100, maximum: 100 } },
  fixedStepSeconds: { type: 'number', minimum: 1 / 240, maximum: 1 / 30 },
  maxSubsteps: { type: 'integer', minimum: 1, maximum: 8 },
  impulse: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number', minimum: -10000, maximum: 10000 } },
  ticks: { type: 'integer', minimum: 1, maximum: 240 },
  controllerMode: { type: 'string', enum: ['ball', 'rocket'] },
})

const XR_PHYSICS_BODY_FIELD_NAMES = Object.freeze([
  'bodyMode', 'massKg', 'friction', 'restitution', 'linearDamping', 'collisionGroup', 'collisionMask',
])

const buildXrPhysicsOperationSchema = ({ scope, operation, fields = [], required = [], requireOneOf = [] }) => ({
  type: 'object',
  additionalProperties: false,
  required: ['scope', 'operation', ...required],
  properties: {
    scope: { const: scope },
    operation: { const: operation },
    ...Object.fromEntries(fields.map(field => [field, XR_PHYSICS_CONTROL_FIELDS[field]])),
  },
  ...(requireOneOf.length ? { minProperties: 3 + required.length } : {}),
})

export const XR_PHYSICS_CONTROL_INPUT_SCHEMA = Object.freeze({
  oneOf: [
    ...['play', 'pause', 'stop', 'reset'].map(operation => buildXrPhysicsOperationSchema({ scope: 'world', operation })),
    buildXrPhysicsOperationSchema({ scope: 'world', operation: 'step', fields: ['ticks'] }),
    buildXrPhysicsOperationSchema({ scope: 'world', operation: 'configure', fields: ['gravity', 'fixedStepSeconds', 'maxSubsteps'], requireOneOf: ['gravity', 'fixedStepSeconds', 'maxSubsteps'] }),
    buildXrPhysicsOperationSchema({ scope: 'body', operation: 'attach', fields: ['subjectId', ...XR_PHYSICS_BODY_FIELD_NAMES], required: ['subjectId', 'bodyMode'] }),
    buildXrPhysicsOperationSchema({ scope: 'body', operation: 'configure', fields: ['subjectId', ...XR_PHYSICS_BODY_FIELD_NAMES], required: ['subjectId'], requireOneOf: XR_PHYSICS_BODY_FIELD_NAMES }),
    buildXrPhysicsOperationSchema({ scope: 'body', operation: 'detach', fields: ['subjectId'], required: ['subjectId'] }),
    buildXrPhysicsOperationSchema({ scope: 'impulse', operation: 'impulse', fields: ['subjectId', 'impulse'], required: ['subjectId', 'impulse'] }),
    buildXrPhysicsOperationSchema({ scope: 'controller', operation: 'develop-run', fields: ['controllerMode'] }),
    ...['pause', 'resume', 'reset', 'exit'].map(operation => buildXrPhysicsOperationSchema({ scope: 'controller', operation })),
    buildXrPhysicsOperationSchema({ scope: 'controller', operation: 'select', fields: ['controllerMode'], required: ['controllerMode'] }),
    buildXrPhysicsOperationSchema({ scope: 'controller', operation: 'step', fields: ['ticks'] }),
  ],
})

const XR_SCENE_CONTROL_FIELDS = Object.freeze({
  invocation: { type: 'string', minLength: 1, pattern: '\\S', description: 'Invocation such as /xr.place @vehicle-helicopter transition=linear, /xr.transform @subject #transform asset=prop-ball position=1,0,-2, /xr.physics @canvas #controller operation=develop-run mode=ball, or /xr.present @scene #reticle.' },
  action: { type: 'string', enum: ['stage', 'place', 'transform', 'transition', 'label', 'remove', 'physics', 'present'] },
  stageId: { type: 'string', minLength: 1, pattern: '\\S' },
  assetId: { type: 'string', minLength: 1, pattern: '\\S' },
  subjectId: { type: 'string', minLength: 1, maxLength: 160, pattern: '\\S' },
  label: { type: 'string', minLength: 1, maxLength: 80, pattern: '\\S' },
  transition: { type: 'string', enum: ['linear', 'hold'] },
  position: { type: 'array', minItems: 3, maxItems: 3, prefixItems: [
    { type: 'number', minimum: -50, maximum: 50 },
    { type: 'number', minimum: 0, maximum: 50 },
    { type: 'number', minimum: -50, maximum: 50 },
  ] },
  rotationYDegrees: { type: 'number', minimum: -180, maximum: 180 },
  scale: { type: 'number', minimum: 0.25, maximum: 4 },
  color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
  physics: XR_PHYSICS_CONTROL_INPUT_SCHEMA,
})

const buildXrSceneStructuredActionSchema = ({ action, fields = [], required = fields }) => ({
  type: 'object',
  additionalProperties: false,
  required: ['action', ...required],
  properties: {
    action: { const: action },
    ...Object.fromEntries(fields.map(field => [field, XR_SCENE_CONTROL_FIELDS[field]])),
  },
})

export const XR_SCENE_CONTROL_INPUT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: XR_SCENE_CONTROL_FIELDS,
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['invocation'],
      properties: { invocation: XR_SCENE_CONTROL_FIELDS.invocation },
    },
    buildXrSceneStructuredActionSchema({ action: 'stage', fields: ['stageId'] }),
    buildXrSceneStructuredActionSchema({ action: 'place', fields: ['assetId', 'label', 'transition'], required: ['assetId'] }),
    { ...buildXrSceneStructuredActionSchema({ action: 'transform', fields: ['subjectId', 'assetId', 'position', 'rotationYDegrees', 'scale', 'color'], required: ['subjectId'] }), minProperties: 3 },
    buildXrSceneStructuredActionSchema({ action: 'transition', fields: ['subjectId', 'transition'], required: ['subjectId'] }),
    buildXrSceneStructuredActionSchema({ action: 'label', fields: ['subjectId', 'label'] }),
    buildXrSceneStructuredActionSchema({ action: 'remove', fields: ['subjectId'] }),
    buildXrSceneStructuredActionSchema({ action: 'physics', fields: ['physics'] }),
    buildXrSceneStructuredActionSchema({ action: 'present' }),
  ],
})

export const XR_SCENE_INSPECTION_OUTPUT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: true,
  required: ['schema', 'webMcpTools', 'sceneReady', 'catalogDefaults', 'invocationGrammar', 'environments', 'assets', 'runtime', 'physics', 'immersivePlacement'],
  properties: {
    catalogDefaults: {
      type: 'object',
      additionalProperties: false,
      required: ['terrainId', 'assetId'],
      properties: {
        terrainId: { type: 'string', minLength: 1 },
        assetId: { type: 'string', minLength: 1 },
      },
    },
    environments: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: true,
        required: ['id', 'label', 'kind', 'default', 'sizeMeters', 'invocation'],
        properties: {
          id: { type: 'string', minLength: 1 },
          label: { type: 'string', minLength: 1 },
          kind: { type: 'string', enum: ['terrain', 'environment'] },
          default: { type: 'boolean' },
          sizeMeters: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number', exclusiveMinimum: 0 } },
          invocation: { type: 'string', pattern: '^/xr\\.stage\\s+@' },
        },
      },
    },
    assets: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: true,
        required: ['id', 'label', 'category', 'default', 'featured', 'dimensionsMeters', 'mobile', 'invocation'],
        properties: {
          id: { type: 'string', minLength: 1 },
          label: { type: 'string', minLength: 1 },
          category: { type: 'string', enum: ['people', 'animals', 'vehicles', 'furniture', 'props'] },
          default: { type: 'boolean' },
          featured: { type: 'boolean' },
          dimensionsMeters: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number', exclusiveMinimum: 0 } },
          mobile: { type: 'boolean' },
          invocation: { type: 'string', pattern: '^/xr\\.place\\s+@' },
        },
      },
    },
  },
})

const XR_ANIMATION_CONTROL_FIELDS = Object.freeze({
  invocation: { type: 'string', minLength: 1, pattern: '\\S', description: 'Native invocation such as /animation.control #action-path @selected-actor operation=move-object keys=w+d distance=0.25.' },
  trackKind: { type: 'string', enum: ['character-motion', 'action-path'] },
  presetId: { type: 'string', minLength: 1, pattern: '\\S' },
  targetId: { type: 'string', minLength: 1, pattern: '\\S' },
  timeSeconds: { type: 'number', minimum: 0 },
  markId: { type: 'string', minLength: 1, pattern: '^[a-zA-Z0-9:._-]+$' },
  easing: { type: 'string', enum: ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'hold'] },
  gait: { type: 'string', enum: ['hold', 'walk', 'jog', 'run', 'wheeled', 'flight', 'drop'] },
  position: {
    type: 'array',
    description: 'Cast mark [x, y, z] position in stage meters. Timing remains owned by BottomPanel Timeline.',
    minItems: 3,
    maxItems: 3,
    items: { type: 'number', minimum: -1000, maximum: 1000 },
  },
  keys: {
    type: 'array',
    description: 'One or more WASD or arrow keys. Opposites cancel and diagonal movement is normalized.',
    minItems: 1,
    maxItems: 8,
    uniqueItems: true,
    items: { type: 'string', enum: ['w', 'a', 's', 'd', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] },
  },
  distanceMeters: { type: 'number', exclusiveMinimum: 0, maximum: 10 },
  fine: { type: 'boolean', description: 'Use the shared 0.05 m precision step when distanceMeters is omitted.' },
})

const buildXrAnimationOperationSchema = ({ operation, fields = [], required = [] }) => ({
  type: 'object',
  additionalProperties: false,
  required: ['operation', ...required],
  properties: {
    operation: { const: operation },
    ...Object.fromEntries(fields.map(field => [field, XR_ANIMATION_CONTROL_FIELDS[field]])),
  },
})

export const XR_ANIMATION_CONTROL_INPUT_SCHEMA = Object.freeze({
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['invocation'],
      properties: { invocation: XR_ANIMATION_CONTROL_FIELDS.invocation },
    },
    buildXrAnimationOperationSchema({ operation: 'apply', fields: ['trackKind', 'presetId', 'targetId'], required: ['presetId'] }),
    buildXrAnimationOperationSchema({ operation: 'clear', fields: ['trackKind', 'targetId'] }),
    {
      type: 'object',
      additionalProperties: false,
      required: ['operation', 'markKind', 'markId'],
      properties: {
        operation: { const: 'configure-mark' },
        markKind: { const: 'cast' },
        markId: XR_ANIMATION_CONTROL_FIELDS.markId,
        targetId: XR_ANIMATION_CONTROL_FIELDS.targetId,
        trackKind: { const: 'action-path' },
        easing: XR_ANIMATION_CONTROL_FIELDS.easing,
        gait: XR_ANIMATION_CONTROL_FIELDS.gait,
        position: XR_ANIMATION_CONTROL_FIELDS.position,
      },
      anyOf: [
        { properties: { easing: XR_ANIMATION_CONTROL_FIELDS.easing }, required: ['easing'] },
        { properties: { gait: XR_ANIMATION_CONTROL_FIELDS.gait }, required: ['gait'] },
        { properties: { position: XR_ANIMATION_CONTROL_FIELDS.position }, required: ['position'] },
      ],
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['operation', 'markKind', 'markId', 'easing'],
      properties: {
        operation: { const: 'configure-mark' },
        markKind: { const: 'camera' },
        markId: XR_ANIMATION_CONTROL_FIELDS.markId,
        easing: XR_ANIMATION_CONTROL_FIELDS.easing,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['operation', 'keys'],
      properties: {
        operation: { const: 'move-object' },
        targetId: XR_ANIMATION_CONTROL_FIELDS.targetId,
        trackKind: { const: 'action-path' },
        markId: XR_ANIMATION_CONTROL_FIELDS.markId,
        keys: XR_ANIMATION_CONTROL_FIELDS.keys,
        distanceMeters: XR_ANIMATION_CONTROL_FIELDS.distanceMeters,
        fine: XR_ANIMATION_CONTROL_FIELDS.fine,
      },
    },
    ...['play', 'pause', 'export'].map(operation => buildXrAnimationOperationSchema({ operation })),
    buildXrAnimationOperationSchema({ operation: 'scrub', fields: ['timeSeconds'], required: ['timeSeconds'] }),
  ],
})
