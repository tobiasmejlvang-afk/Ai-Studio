import sys
import unittest
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0,str(Path(__file__).resolve().parents[1] / "local-model"))
from contact_shadow import _bottom_support, apply_contact_shadow
from replace_transition import compose_reference, prepare_reference


def fixture(surface_offset=0, flat=False, directional=False):
    width,height=180,146
    active=np.zeros((height,width),dtype=bool)
    active[28:124,34:146]=True
    reference=Image.new("RGBA",(64,76))
    draw=ImageDraw.Draw(reference)
    draw.rounded_rectangle((12,4,50,68),radius=11,fill=(32,145,161,182))
    draw.rounded_rectangle((18,10,46,65),radius=8,fill=(42,163,179,255))
    temporary=np.full((height,width,3),170,dtype=np.uint8)
    _,_,shape=prepare_reference(temporary,active,reference,np,Image)
    baseline=shape.subject[0].start+_bottom_support(shape.alpha,np)[0]
    y,x=np.ogrid[:height,:width]
    grain=((x*29+y*17)%13-6)*.46
    ground=y>=baseline+surface_offset
    backing=np.zeros((height,width,3),dtype=np.uint8)
    for channel,tone in enumerate((175,146,117)):
        backing[:,:,channel]=np.clip(tone+grain-(29*ground if not flat else 0),0,255)
    pristine=backing.copy()
    if directional:
        dim=.39*np.exp(-.5*((x-104)/14)**2-.5*((y-(baseline+6))/4)**2)
        pristine=np.rint(pristine*(1-dim[:,:,None])).astype(np.uint8)
    _,_,placement=prepare_reference(pristine,active,reference,np,Image)
    return backing,placement,active,baseline


class ContactShadow(unittest.TestCase):
    def test_support_produces_shadow_without_changing_protected_or_matte_pixels(self):
        source,placement,active,baseline=fixture(directional=True)
        old=compose_reference(source.copy(),placement,np)
        new=compose_reference(apply_contact_shadow(source.copy(),placement,np,has_matte=True),placement,np)
        changed=np.any(old!=new,axis=2)
        y,x=np.where(changed)
        self.assertGreater(len(y),70)
        self.assertTrue(np.all(active[changed]))
        self.assertFalse(np.any(changed[placement.subject] & (placement.alpha>0)))
        self.assertGreaterEqual(int(y.min()),baseline-2)
        self.assertLessEqual(int(y.max()),baseline+18)
        self.assertGreater(float(x.mean()),90)
        self.assertTrue(np.all(new[changed]<=old[changed]))
        self.assertGreater(int(np.max(old.astype(int)-new.astype(int))),15)

    def test_opaque_reference_and_disabled_shadow_are_exact_noops(self):
        image,placement,_,_=fixture()
        np.testing.assert_array_equal(apply_contact_shadow(image.copy(),placement,np,has_matte=False),image)
        np.testing.assert_array_equal(apply_contact_shadow(image.copy(),placement,np,has_matte=True,strength=0),image)

    def test_ambiguous_wall_and_floating_reference_are_exact_noops(self):
        for options in ({"flat":True},{"surface_offset":14}):
            image,placement,_,_=fixture(**options)
            np.testing.assert_array_equal(apply_contact_shadow(image.copy(),placement,np,has_matte=True),image)

    def test_strength_changes_the_shadow_gradually(self):
        image,placement,_,_=fixture()
        soft=apply_contact_shadow(image.copy(),placement,np,has_matte=True,strength=.5)
        regular=apply_contact_shadow(image.copy(),placement,np,has_matte=True)
        self.assertTrue(np.all(regular<=soft))
        self.assertGreater(int(soft.sum()),int(regular.sum()))

    def test_confirmed_surface_relaxes_missing_cue_but_respects_visible_gap(self):
        flat,placement,active,baseline=fixture(flat=True)
        corrected=apply_contact_shadow(flat.copy(),placement,np,has_matte=True,assume_surface=True)
        changed=np.any(flat!=corrected,axis=2)
        self.assertTrue(np.any(changed[baseline:]))
        self.assertTrue(np.all(active[changed]))
        self.assertFalse(np.any(changed[placement.subject] & (placement.alpha>0)))
        floating,placement,_,_=fixture(surface_offset=14)
        np.testing.assert_array_equal(
            apply_contact_shadow(floating.copy(),placement,np,has_matte=True,assume_surface=True),floating)


if __name__=="__main__":
    unittest.main()
