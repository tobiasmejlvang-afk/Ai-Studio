"""Ground a reference matte on MI-GAN's replacement backing, inside the selection."""


def _bottom_support(alpha, np):
    """Find the substantial bottom of the matte, ignoring isolated alpha flecks."""
    peak = int(alpha.max())
    if peak < 40:
        return None
    substantial = alpha >= max(24, round(peak * 0.53))
    _, x = np.where(substantial)
    if not x.size:
        return None
    width = int(x.max() - x.min() + 1)
    min_width = max(2, round(width * .085))
    supported_rows = np.flatnonzero(substantial.sum(axis=1) >= min_width)
    if not supported_rows.size:
        return None
    bottom = int(supported_rows[-1])
    foot_height = max(2, round(alpha.shape[0] * .055))
    _, footprint = np.where(substantial[max(0, bottom - foot_height + 1):bottom + 1])
    left, right = np.percentile(footprint, [10, 90])
    return bottom, float((left + right) * .5), float(max(3, right-left+1)), width


def _surface_break(raster, side_bands, baseline, rise, below, np):
    """Score only horizontal transitions supported by both sides of the matte."""
    top = max(2, baseline-rise)
    bottom = min(raster.shape[0]-2, baseline+below+1)
    if bottom <= top:
        return None
    segment = raster[top-2:bottom+2]
    profiles = [np.median(segment[:, band, :], axis=1).astype(np.float32) for band in side_bands]
    gradients = [
        (profile[2:-2]+profile[3:-1]-profile[1:-3]-profile[:-4])*.5
        for profile in profiles
    ]
    left, right = gradients
    near_left = np.linalg.norm(left, axis=1)
    near_right = np.linalg.norm(right, axis=1)
    agreement = (left*right).sum(axis=1) / np.maximum(near_left*near_right, 1)
    scores = np.minimum(near_left,near_right)*np.maximum(agreement,0)
    index = int(np.argmax(scores))
    if scores[index] < 11:
        return None
    # The gradient looks up to 2 rows to either side. Use the center of the
    # contiguous high-energy rows, so a step maps to the first ground row.
    width = np.flatnonzero(scores >= .78*scores[index])
    same = width[np.abs(width-index) <= 3]
    return top+round(float(np.median(same))), float(scores[index])


def _source_light_cue(pristine, backing, baseline, center, width, depth, np):
    """Estimate direction from a neutral, localized darkening in the old source."""
    top = max(0, baseline+1)
    bottom = min(backing.shape[0], baseline+depth+1)
    half = max(5, round(width*.80))
    left = max(0, round(center)-half)
    right = min(backing.shape[1], round(center)+half+1)
    if bottom-top < 3 or right-left < 8:
        return None
    original = pristine[top:bottom,left:right].astype(np.float32)
    synthetic = backing[top:bottom,left:right].astype(np.float32)
    # Normalize by available light. A cast shadow tends to dim all three
    # channels together; strongly colored remnants of the old object do not.
    dimming = (synthetic-original) / np.maximum(synthetic,45)
    value = dimming.mean(axis=2)
    quiet = dimming.std(axis=2) < .105
    good = (value > .07) & (value < .62) & quiet
    if np.count_nonzero(good) < max(7, round(value.size*.075)) or np.mean(good) > .84:
        return None
    weights = np.where(good,value,0)
    x = float((weights*np.arange(left,right)).sum()/weights.sum())
    return float(np.clip(x-center, -.30*width, .30*width)), float(np.median(value[good]))


def _supporting_surface(backing, pristine, baseline, subject_left, subject_width, subject_height, center, np,
                        *, assume_surface=False):
    """Keep automatic shadows off a clearly separated background or sky."""
    border = max(4, round(subject_width*.15))
    gap = max(1, round(subject_width*.04))
    subject_right = subject_left+subject_width
    bands = (slice(max(0,subject_left-border-gap), max(0,subject_left-gap)),
             slice(min(backing.shape[1],subject_right+gap), min(backing.shape[1],subject_right+gap+border)))
    if min(band.stop-band.start for band in bands) < 3:
        return (baseline,(0.0,.16)) if assume_surface else None
    tolerance = max(3,round(subject_height*.09))
    rise = max(8,round(subject_height*.42))
    below = max(12,round(subject_height*.24))
    source_edge = _surface_break(pristine,bands,baseline,rise,below,np)
    backing_edge = _surface_break(backing,bands,baseline,rise,below,np)
    cue = _source_light_cue(pristine,backing,baseline,center,subject_width,below,np)
    # Prefer the untouched photographic evidence. The generated backplate may
    # have a blurred transition or a stray hallucinated horizontal edge.
    edge = source_edge or backing_edge
    if edge and edge[0] > baseline+tolerance:
        # A nearby saucer rim or table lip can sit below a viable contact
        # when the existing shadows point to a nearer surface. Require both
        # that local evidence and explicit confirmation in this case.
        if assume_surface and cue and edge[0] <= baseline+max(tolerance+3,round(subject_height*.19)):
            return baseline,cue
        return None
    if edge is None and cue is None:
        return (baseline,(0.0,.16)) if assume_surface else None
    floor = min(baseline,edge[0]) if edge else baseline
    return floor, cue


def apply_contact_shadow(generated_rgb, placement, np, *, has_matte=False, strength=1.0, assume_surface=False):
    """Darken a bounded area under the matte. Input RGB is modified in place.

    The MI-GAN backing is the light source for the compositing operation. Its
    texture is retained by multiplying linear-light values. An original photo
    may provide additional direction evidence, but no pixels are copied from
    the old subject or its shadow. A confirmed surface allows a short diffuse
    shadow when lighting is ambiguous, while a visible gap still prevents it.
    """
    strength = float(np.clip(strength,0,1.5))
    if not has_matte or not strength:
        return generated_rgb
    support = _bottom_support(placement.alpha,np)
    if support is None:
        return generated_rgb
    bottom, center, foot_width, subject_width = support
    rows, cols = placement.selection
    subject_rows, subject_cols = placement.subject
    backing = generated_rgb[placement.selection]
    left = subject_cols.start-cols.start
    top = subject_rows.start-rows.start
    baseline = top+bottom
    center += left
    subject_height = placement.alpha.shape[0]
    if baseline+3 >= backing.shape[0]:
        return generated_rgb
    contact_half = max(2,round(foot_width*.45))
    contact_left = max(0,round(center)-contact_half)
    contact_right = min(backing.shape[1],round(center)+contact_half+1)
    contact_rows = placement.feather[baseline+1:baseline+4,contact_left:contact_right]
    if not np.any(contact_rows >= 24):
        return generated_rgb
    surface = _supporting_surface(backing,placement.pristine,baseline,left,subject_width,subject_height,center,np,
                                  assume_surface=assume_surface)
    if surface is None:
        return generated_rgb
    floor, cue = surface
    direction, measured_density = cue or (0.0, .23)

    depth = min(backing.shape[0]-baseline-1, max(4,round(subject_height*.20)))
    soft_x = max(3.0, foot_width*.43, subject_width*.21)
    soft_y = max(1.0, depth*.29)
    core_x = max(1.5, foot_width*.31)
    core_y = max(.75, min(2.4, soft_y*.48))
    storage_radius_x = max(5,round(3.1*soft_x+abs(direction)))
    x0 = max(0, int(center)-storage_radius_x)
    x1 = min(backing.shape[1], round(center)+storage_radius_x+1)
    y0 = max(0,floor,baseline-round(core_y*1.1))
    y1 = min(backing.shape[0], baseline+depth+1)
    if x0>=x1 or y0>=y1:
        return generated_rgb
    ys,xs = np.ogrid[y0:y1,x0:x1]
    core = np.exp(-.5*((xs-center)/core_x)**2-.5*((ys-(baseline+.40*core_y))/core_y)**2)
    ambient = np.exp(-.5*((xs-(center+direction))/soft_x)**2-.5*((ys-(baseline+.75*soft_y))/soft_y)**2)
    density = np.clip(measured_density*.82+.10,.19,.44)
    amount = 1-(1-.55*core)*(1-density*ambient)
    amount = np.minimum(.66, amount*strength)
    # Fade out before the storage window ends, including along an irregular
    # painted selection or a narrow margin at the foot.
    fade_y = np.clip((y1-1-ys)/max(1.0,soft_y),0,1)
    amount *= fade_y * (placement.feather[y0:y1,x0:x1].astype(np.float32)/255)

    # Keep every reference-matte pixel, including its partially transparent rim,
    # identical after composition. Shadow touches the silhouette from outside.
    overlap_top, overlap_bottom = max(y0,top), min(y1,top+placement.alpha.shape[0])
    overlap_left, overlap_right = max(x0,left), min(x1,left+placement.alpha.shape[1])
    if overlap_top<overlap_bottom and overlap_left<overlap_right:
        matte = placement.alpha[overlap_top-top:overlap_bottom-top,overlap_left-left:overlap_right-left]
        amount[overlap_top-y0:overlap_bottom-y0,overlap_left-x0:overlap_right-x0][matte>0] = 0

    affected = amount > .005
    if not np.any(affected):
        return generated_rgb
    area = backing[y0:y1,x0:x1]
    codes = np.arange(256,dtype=np.float32)/255
    linear = np.where(codes<=.04045,codes/12.92,((codes+.055)/1.055)**2.4)
    dark = linear[area[affected]]*(1-amount[affected,None])
    srgb = np.where(dark<=.0031308,12.92*dark,1.055*dark**(1/2.4)-.055)
    area[affected] = np.rint(srgb*255).clip(0,255).astype(np.uint8)
    return generated_rgb
