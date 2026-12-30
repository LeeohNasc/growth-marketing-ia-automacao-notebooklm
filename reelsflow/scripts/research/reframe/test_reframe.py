"""Testes da lógica de acompanhamento (sem detector, sem vídeo): python -m unittest test_reframe"""
import unittest

from reframe import Smooth, crop_bounds, pick_target


class T(unittest.TestCase):
    def test_dead_zone_sem_tremor(self):
        s = Smooth()
        for i in range(50):
            s.step(i * 0.2, 0.2, 0.5 + (0.015 if i % 2 else -0.015))  # rosto oscilando ±1,5% (dentro da zona morta)
        self.assertEqual(len({x for _, x in s.path}), 1)

    def test_pan_limitado(self):
        s = Smooth()
        s.step(0, 0, 0.5)
        self.assertEqual(Smooth().step(0, 0, 0.8), 0.8)  # 1º quadro já começa no rosto
        s.step(0.2, 0.2, 0.9)  # alvo salta 40%
        self.assertAlmostEqual(s.x, 0.5 + 0.35 * 0.2, places=4)

    def test_sem_rosto_segura_e_volta_ao_centro(self):
        s = Smooth(max_speed=10)
        s.step(0, 0, 0.8)
        s.step(0.5, 0.5, None)
        self.assertAlmostEqual(s.x, 0.8)  # dentro do hold
        s.step(2.0, 1.5, None)
        self.assertAlmostEqual(s.x, 0.5)  # fallback centro

    def test_continuidade_prefere_o_mesmo_rosto(self):
        faces = [(0.3, 0.5, 0.1, 0.1, 0.9), (0.7, 0.5, 0.3, 0.3, 0.9)]
        self.assertEqual(pick_target(faces, 0.32), 0.3)
        self.assertEqual(pick_target(faces, None), 0.7)

    def test_recorte_nunca_sai_do_quadro(self):
        self.assertEqual(crop_bounds(0.0, 1920, 1080), (0, 608))
        self.assertEqual(crop_bounds(1.0, 1920, 1080), (1920 - 608, 608))


if __name__ == "__main__":
    unittest.main()
