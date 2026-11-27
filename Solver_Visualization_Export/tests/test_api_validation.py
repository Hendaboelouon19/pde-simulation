import unittest

from api import validate_request_inputs
from pde_solver import BASELINE


class ApiInputValidationTests(unittest.TestCase):
    def test_accepts_exact_study_inputs(self):
        self.assertEqual(validate_request_inputs(BASELINE), {key: float(value) for key, value in BASELINE.items()})

    def test_rejects_missing_and_extra_keys(self):
        missing = dict(BASELINE)
        missing.pop("q")
        with self.assertRaisesRegex(ValueError, "exactly"):
            validate_request_inputs(missing)

        extra = {**BASELINE, "dt": 0.1}
        with self.assertRaisesRegex(ValueError, "exactly"):
            validate_request_inputs(extra)

    def test_rejects_boolean_nonfinite_and_out_of_range_values(self):
        for value in (True, float("nan"), float("inf"), 1000):
            with self.subTest(value=value):
                candidate = dict(BASELINE)
                candidate["a"] = value
                with self.assertRaises(ValueError):
                    validate_request_inputs(candidate)


if __name__ == "__main__":
    unittest.main()