// Customer review data. Everything here reads real rows: the public views
// product_ratings_public and product_reviews_public for the storefront, and the
// customer's own rows for the account panel.
//
// The review tables ship as migration supabase/migrations/
// 20261203000100_product_reviews.sql. Until that migration is applied to the
// project, PostgREST answers PGRST205 for these objects. That is a "no reviews
// yet" state, not a storefront error, so every helper returns empty data with
// available:false instead of throwing.

import { supabase } from '../supabaseClient';

const MISSING_OBJECT_CODES = new Set(['PGRST205', 'PGRST202', '42P01']);

export function isMissingObject(error) {
  return Boolean(error) && MISSING_OBJECT_CODES.has(error.code);
}

/** { [productId]: { count, average } } plus whether the review store exists. */
export async function fetchProductRatings() {
  const { data, error } = await supabase
    .from('product_ratings_public')
    .select('product_id, review_count, average_rating');

  if (error) {
    if (!isMissingObject(error)) {
      console.error('Could not load product ratings:', error.message);
    }
    return { ratings: {}, available: false };
  }

  const ratings = {};
  (data || []).forEach((row) => {
    const count = Number(row.review_count) || 0;
    if (count <= 0) return;
    ratings[row.product_id] = {
      count,
      average: Number(row.average_rating) || 0
    };
  });

  return { ratings, available: true };
}

const REVIEW_COLUMNS = 'id, product_id, product_name, rating, body, author_name, created_at';

/**
 * The newest published reviews for the "Notes from our customers" section.
 *
 * The section is public, so it must return the same rows for a visitor, the
 * review author and any other signed-in customer. public.recent_product_reviews()
 * reads them with the owner's rights. The view is only a fallback for a project
 * where that function is not applied yet: the view builds on public.products,
 * whose SELECT is manager-only, so it can return nothing when it runs with the
 * caller's rights.
 */
export async function fetchRecentReviews(limit = 6) {
  const { data: rows, error: rpcError } = await supabase.rpc('recent_product_reviews', {
    p_limit: limit
  });

  if (!rpcError && Array.isArray(rows)) {
    return { reviews: rows, available: true };
  }

  const { data, error } = await supabase
    .from('product_reviews_public')
    .select(REVIEW_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    if (!isMissingObject(error)) {
      console.error('Could not load customer reviews:', error.message);
    }
    return { reviews: [], available: false };
  }

  return { reviews: data || [], available: true };
}

/** The signed-in customer's own reviews, keyed by order item in the caller. */
export async function fetchMyReviews() {
  const { data, error } = await supabase
    .from('product_reviews')
    .select('id, order_item_id, product_id, rating, body, created_at')
    .order('created_at', { ascending: false });

  if (error) {
    if (!isMissingObject(error)) {
      console.error('Could not load your reviews:', error.message);
    }
    return { reviews: [], available: false };
  }

  return { reviews: data || [], available: true };
}

/** The buyer marks a completed order as received. Returns the RPC payload. */
export async function confirmOrderReceipt(orderId) {
  return supabase.rpc('confirm_order_receipt', { p_order_id: Number(orderId) });
}

/** Submit one review for one purchased order line. */
export async function submitProductReview({ orderItemId, rating, body }) {
  return supabase.rpc('submit_product_review', {
    p_order_item_id: Number(orderItemId),
    p_rating: Number(rating),
    p_body: body?.trim() ? body.trim() : null
  });
}

/** Storefront-wide average and total, weighted by each product's review count. */
export function summarizeRatings(ratings) {
  let count = 0;
  let total = 0;

  Object.values(ratings || {}).forEach((rating) => {
    count += rating.count;
    total += rating.count * rating.average;
  });

  return { count, average: count > 0 ? total / count : 0 };
}
