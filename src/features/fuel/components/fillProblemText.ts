import type { FillProblem } from '~/features/fuel/logic/fuel';

export const PROBLEM_TEXT: Record<FillProblem, string> = {
  duplicate: 'logged twice. This copy is not counted, so delete it.',
  overCapacity: 'more litres than the tank holds. Check the litres.',
  price: 'the price per litre is far from your other fills. Check the litres and the amount.',
};
