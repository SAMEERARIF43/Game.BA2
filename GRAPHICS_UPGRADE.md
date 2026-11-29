# Strike Force — Graphics Upgrade

This pass improves presentation only; gameplay, hitboxes, map collision, weapons damage, and movement systems are unchanged.

## Included improvements

- Sharper first-person and map surface detail through 128px operator/weapon textures and anisotropic filtering.
- More responsive PBR materials with controlled environment response and clear coat on reflective surfaces.
- Cinematic ACES tone mapping, FXAA, sharpening, vignette, and tuned bloom defaults.
- Stronger sun and hemispheric lighting plus a cool directional fill for readable characters in shadow.
- More detailed operator silhouettes with decorative shoulder plates and collar geometry that do not alter authoritative hitboxes.
- Added top rails and small status indicators to firearm silhouettes for clearer weapon identity.
- Existing map-specific procedural materials, emissive props, shadows, VFX pooling, and collision behavior preserved.

## Validation

- `npm run lint` passes.
- `npm run build` passes.
- `npx tsx --test tests/batch14-visuals.test.ts tests/batch15-vfx.test.ts` passes all 13 tests.
- The full legacy suite still contains one pre-existing unrelated failure in `tests/batch23-respawn-fix.test.ts` because `MatchManager.initMatch()` is missing from the uploaded project.
