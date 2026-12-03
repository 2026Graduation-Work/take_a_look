//! `experiments.e0_range.monthly_ranges`의 칸별 분위수 계산을 Rust로 옮긴 것(#534).
//! 계약은 `experiments/tests/test_native_monthly_quantiles.py`의 `reference`다.

use std::collections::BTreeMap;

use numpy::{IntoPyArray, PyArray1, PyReadonlyArray1};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

type Quantiles<'py> = (
    Bound<'py, PyArray1<i64>>,
    Bound<'py, PyArray1<i64>>,
    Bound<'py, PyArray1<f64>>,
    Bound<'py, PyArray1<f64>>,
    Bound<'py, PyArray1<f64>>,
    Bound<'py, PyArray1<i64>>,
);

/// pandas 기본(linear) 분위수. `sorted`는 NaN 없이 오름차순이고 비어 있지 않다.
fn linear(sorted: &[f64], q: f64) -> f64 {
    let pos = q * (sorted.len() - 1) as f64;
    let lo = pos.floor() as usize;
    let hi = (lo + 1).min(sorted.len() - 1);
    sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo as f64)
}

/// 달 m마다 `window_start[m] <= return_day < window_end[m]`인 행을 칸(`cell`)별로 모아
/// `value`의 10, 50, 90% 분위수(pandas 기본 linear 보간)를 구한다. 표본이 `min_cell` 미만인 칸은 뺀다.
/// 표본 수는 pandas `size()`처럼 NaN도 세고, 분위수는 NaN을 빼고 구한다(전부 NaN이면 NaN).
/// 반환: (달 번호, 칸, q10, q50, q90, 표본 수) 배열 여섯 개, 달 번호와 칸 순서로 정렬.
#[pyfunction]
fn monthly_quantiles<'py>(
    py: Python<'py>,
    window_start: PyReadonlyArray1<'py, i64>,
    window_end: PyReadonlyArray1<'py, i64>,
    return_day: PyReadonlyArray1<'py, i64>,
    cell: PyReadonlyArray1<'py, i64>,
    value: PyReadonlyArray1<'py, f64>,
    min_cell: usize,
) -> PyResult<Quantiles<'py>> {
    let (start, end) = (window_start.as_slice()?, window_end.as_slice()?);
    let (day, cell, value) = (return_day.as_slice()?, cell.as_slice()?, value.as_slice()?);
    if start.len() != end.len() || day.len() != cell.len() || day.len() != value.len() {
        return Err(PyValueError::new_err(
            "monthly_quantiles: 달 배열끼리, 행 배열끼리 길이가 같아야 한다",
        ));
    }
    // 날짜 순으로 한 번 정렬해 두고 달마다 이분 탐색으로 구간만 본다
    let mut order: Vec<usize> = (0..day.len()).collect();
    order.sort_unstable_by_key(|&i| day[i]);
    let sorted_day: Vec<i64> = order.iter().map(|&i| day[i]).collect();

    let (mut month, mut out_cell, mut q10, mut q50, mut q90, mut n) = (
        Vec::new(),
        Vec::new(),
        Vec::new(),
        Vec::new(),
        Vec::new(),
        Vec::new(),
    );
    for (m, (&s, &e)) in start.iter().zip(end).enumerate() {
        let lo = sorted_day.partition_point(|&d| d < s);
        let hi = sorted_day.partition_point(|&d| d < e).max(lo);
        let mut groups: BTreeMap<i64, (usize, Vec<f64>)> = BTreeMap::new();
        for &i in &order[lo..hi] {
            let g = groups.entry(cell[i]).or_default();
            g.0 += 1;
            if !value[i].is_nan() {
                g.1.push(value[i]);
            }
        }
        for (c, (size, mut values)) in groups {
            if size < min_cell {
                continue;
            }
            values.sort_unstable_by(f64::total_cmp);
            let pick = |q| {
                if values.is_empty() {
                    f64::NAN
                } else {
                    linear(&values, q)
                }
            };
            month.push(m as i64);
            out_cell.push(c);
            q10.push(pick(0.1));
            q50.push(pick(0.5));
            q90.push(pick(0.9));
            n.push(size as i64);
        }
    }
    Ok((
        month.into_pyarray(py),
        out_cell.into_pyarray(py),
        q10.into_pyarray(py),
        q50.into_pyarray(py),
        q90.into_pyarray(py),
        n.into_pyarray(py),
    ))
}

#[pymodule]
fn takealook_native(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(monthly_quantiles, m)?)
}
