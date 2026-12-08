import { Fragment } from "react";
import { formatDuration } from "../utils/formatDuration.js";
import { formatPrice } from "../utils/formatPrice.js";
import type { RecurringPriceRate } from "../utils/getRecurringFlatFeePrice.js";

/** Shared rendering for fees whose service cadences differ from the plan or one another. */
export const RecurringPrices = ({
  rates,
  currency,
  amountClassName,
  cadenceClassName,
}: {
  rates: RecurringPriceRate[];
  currency?: string;
  amountClassName?: string;
  cadenceClassName?: string;
}) => (
  <span className="inline-flex flex-wrap items-baseline gap-x-1">
    {rates.map((rate, index) => (
      <Fragment key={rate.billingCadence ?? index}>
        {index > 0 && (
          <span className="text-muted-foreground font-normal"> + </span>
        )}
        <span className="inline-flex items-baseline gap-1">
          <span className={amountClassName}>
            {formatPrice(rate.amount, currency)}
          </span>
          {rate.billingCadence && (
            <span className={cadenceClassName}>
              /{formatDuration(rate.billingCadence)}
            </span>
          )}
        </span>
      </Fragment>
    ))}
  </span>
);
