export default function RainfallCoverage({ minimum, maximum, total, pairedDates, dates }) {
  const range = minimum === maximum ? minimum : `${minimum}–${maximum}`;
  return <p className="rainfall-coverage" role="status">
    <span>Common finite cells <strong>{range} / {total}</strong> per date</span>
    <span>Paired dates <strong>{pairedDates} / {dates}</strong></span>
  </p>;
}
