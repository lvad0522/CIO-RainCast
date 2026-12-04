import { useRef, useState } from 'react';
import { rainfallGridBounds, rainfallGridPoint } from '../utils/rainfallPoint';

export default function useRainfallMapSelection(rows, cols, onPoint, onRegion, clearHover) {
  const drag = useRef(null);
  const [dragBounds, setDragBounds] = useState(null);
  const pointAt = event => rainfallGridPoint(event.clientX, event.clientY,
    event.currentTarget.getBoundingClientRect(), rows, cols);
  const moved = (event, start) => Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 5;

  const cancel = event => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setDragBounds(null);
  };

  const handlers = {
    onPointerDown(event) {
      if (!onRegion || event.button !== 0 || drag.current) return;
      const point = pointAt(event);
      if (!point) return;
      drag.current = { point, x: event.clientX, y: event.clientY, id: event.pointerId };
      clearHover();
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event) {
      const start = drag.current;
      if (!start || event.pointerId !== start.id) return;
      const point = pointAt(event);
      setDragBounds(point && moved(event, start) ? rainfallGridBounds(start.point, point) : null);
    },
    onPointerUp(event) {
      const start = drag.current;
      if (!start || event.pointerId !== start.id) return;
      const point = pointAt(event);
      cancel(event);
      if (!point) return;
      if (moved(event, start)) onRegion?.(rainfallGridBounds(start.point, point));
      else onPoint?.(point.i, point.j);
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
  };

  return { drag, dragBounds, handlers };
}
