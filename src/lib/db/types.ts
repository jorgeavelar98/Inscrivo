
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "inscrivo": {
          Tables: {
            "client_accounts": {
                  Row: {
                    "business_id": string,"created_at": string,"lead_status": string,"monthly_price_cents": number | null,"notes": string | null,"owner_emails": (string)[],"owner_name": string | null,"owner_phone": string | null,"stripe_setup_fee_paid": boolean,"subscription_status": string | null,"subscription_tier": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"created_at"?: string,"lead_status"?: string,"monthly_price_cents"?: number | null,"notes"?: string | null,"owner_emails"?: (string)[],"owner_name"?: string | null,"owner_phone"?: string | null,"stripe_setup_fee_paid"?: boolean,"subscription_status"?: string | null,"subscription_tier"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "business_id"?: string,"created_at"?: string,"lead_status"?: string,"monthly_price_cents"?: number | null,"notes"?: string | null,"owner_emails"?: (string)[],"owner_name"?: string | null,"owner_phone"?: string | null,"stripe_setup_fee_paid"?: boolean,"subscription_status"?: string | null,"subscription_tier"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_accounts_business_id_fkey"
      columns: ["business_id"]
isOneToOne: true
      referencedRelation: "client_overview"
      referencedColumns: ["id"]
    }
                  ]
                },"leads": {
                  Row: {
                    "address": string,"assigned_to": string | null,"business_id": string | null,"category": string,"city": string,"client_id": string | null,"first_seen_at": string,"last_seen_at": string,"name": string,"next_follow_up": string | null,"notes": string | null,"phone": string | null,"place_id": string,"rating": number | null,"review_count": number | null,"search_query": string,"state": string,"status": string,"updated_at": string,"website_type": string,"website_uri": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "address": string,"assigned_to"?: string | null,"business_id"?: string | null,"category": string,"city": string,"client_id"?: string | null,"first_seen_at"?: string,"last_seen_at"?: string,"name": string,"next_follow_up"?: string | null,"notes"?: string | null,"phone"?: string | null,"place_id": string,"rating"?: number | null,"review_count"?: number | null,"search_query": string,"state": string,"status"?: string,"updated_at"?: string,"website_type": string,"website_uri"?: string | null
                  }
                  Update: {
                    "address"?: string,"assigned_to"?: string | null,"business_id"?: string | null,"category"?: string,"city"?: string,"client_id"?: string | null,"first_seen_at"?: string,"last_seen_at"?: string,"name"?: string,"next_follow_up"?: string | null,"notes"?: string | null,"phone"?: string | null,"place_id"?: string,"rating"?: number | null,"review_count"?: number | null,"search_query"?: string,"state"?: string,"status"?: string,"updated_at"?: string,"website_type"?: string,"website_uri"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "leads_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "client_overview"
      referencedColumns: ["id"]
    }
                  ]
                },"stripe_events": {
                  Row: {
                    "account_id": string | null,"attempts": number,"business_id": string | null,"claimed_at": string | null,"client_id": string | null,"dead_at": string | null,"id": string,"last_error": string | null,"livemode": boolean | null,"next_attempt_at": string,"processed_at": string | null,"received_at": string,"resource_id": string | null,"resource_kind": string | null,"type": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id"?: string | null,"attempts"?: number,"business_id"?: string | null,"claimed_at"?: string | null,"client_id"?: string | null,"dead_at"?: string | null,"id": string,"last_error"?: string | null,"livemode"?: boolean | null,"next_attempt_at"?: string,"processed_at"?: string | null,"received_at"?: string,"resource_id"?: string | null,"resource_kind"?: string | null,"type": string
                  }
                  Update: {
                    "account_id"?: string | null,"attempts"?: number,"business_id"?: string | null,"claimed_at"?: string | null,"client_id"?: string | null,"dead_at"?: string | null,"id"?: string,"last_error"?: string | null,"livemode"?: boolean | null,"next_attempt_at"?: string,"processed_at"?: string | null,"received_at"?: string,"resource_id"?: string | null,"resource_kind"?: string | null,"type"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "stripe_events_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "client_overview"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "client_overview": {
                  Row: {
                    "billing_lapse_at": string | null,"billing_state": string | null,"booking_count": number | null,"created_at": string,"custom_domain": string | null,"deposit_fee_bps": number | null,"entitlements": NonNullable<Json>,"id": string,"lead_status": string | null,"lock_takes_site_down": boolean | null,"locked_at": string | null,"lockout_days": number | null,"member_count": number | null,"monthly_price_cents": number | null,"name": string,"notes": string | null,"offer_monthly_cents": number | null,"offer_plan": string | null,"offer_setup_cents": number | null,"owner_emails": (string)[] | null,"owner_name": string | null,"owner_phone": string | null,"plan": string,"slug": string,"staff_count": number | null,"status": string,"stripe_setup_fee_paid": boolean | null,"subscription_status": string | null,"subscription_tier": string | null,"vertical": string
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "lead_facets":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"upsert_leads":
{ Args: { "rows": Json }; Returns: number
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "billing_customers": {
                  Row: {
                    "business_id": string,"created_at": string,"livemode": boolean,"stripe_customer_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"created_at"?: string,"livemode": boolean,"stripe_customer_id": string
                  }
                  Update: {
                    "business_id"?: string,"created_at"?: string,"livemode"?: boolean,"stripe_customer_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "billing_customers_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"billing_offers": {
                  Row: {
                    "business_id": string,"created_at": string,"created_by": string | null,"id": string,"monthly_cents": number | null,"plan": string,"setup_cents": number | null,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"monthly_cents"?: number | null,"plan": string,"setup_cents"?: number | null,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "business_id"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"monthly_cents"?: number | null,"plan"?: string,"setup_cents"?: number | null,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "billing_offers_business_id_fkey"
      columns: ["business_id"]
isOneToOne: true
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"billing_subscriptions": {
                  Row: {
                    "business_id": string,"cancel_at": string | null,"created_at": string,"currency": string,"current_period_end": string | null,"ended_at": string | null,"id": string,"lapse_since": string | null,"latest_invoice_id": string | null,"livemode": boolean,"monthly_cents": number | null,"offer_id": string | null,"offer_version": number | null,"plan": string | null,"reconcile_after": string,"reconcile_attempts": number,"status": string,"stripe_created_at": string,"stripe_customer_id": string,"stripe_price_id": string | null,"stripe_subscription_id": string,"stripe_synced_at": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"cancel_at"?: string | null,"created_at"?: string,"currency"?: string,"current_period_end"?: string | null,"ended_at"?: string | null,"id"?: string,"lapse_since"?: string | null,"latest_invoice_id"?: string | null,"livemode": boolean,"monthly_cents"?: number | null,"offer_id"?: string | null,"offer_version"?: number | null,"plan"?: string | null,"reconcile_after"?: string,"reconcile_attempts"?: number,"status": string,"stripe_created_at": string,"stripe_customer_id": string,"stripe_price_id"?: string | null,"stripe_subscription_id": string,"stripe_synced_at": string,"updated_at"?: string
                  }
                  Update: {
                    "business_id"?: string,"cancel_at"?: string | null,"created_at"?: string,"currency"?: string,"current_period_end"?: string | null,"ended_at"?: string | null,"id"?: string,"lapse_since"?: string | null,"latest_invoice_id"?: string | null,"livemode"?: boolean,"monthly_cents"?: number | null,"offer_id"?: string | null,"offer_version"?: number | null,"plan"?: string | null,"reconcile_after"?: string,"reconcile_attempts"?: number,"status"?: string,"stripe_created_at"?: string,"stripe_customer_id"?: string,"stripe_price_id"?: string | null,"stripe_subscription_id"?: string,"stripe_synced_at"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "billing_subscriptions_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "billing_subscriptions_offer_id_fkey"
      columns: ["offer_id"]
isOneToOne: false
      referencedRelation: "billing_offers"
      referencedColumns: ["id"]
    }
                  ]
                },"booking_links": {
                  Row: {
                    "booking_id": string,"business_id": string,"created_at": string,"id": string,"purpose": string,"token_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "booking_id": string,"business_id": string,"created_at"?: string,"id"?: string,"purpose": string,"token_hash": string
                  }
                  Update: {
                    "booking_id"?: string,"business_id"?: string,"created_at"?: string,"id"?: string,"purpose"?: string,"token_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "booking_links_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "booking_links_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"booking_reminders": {
                  Row: {
                    "booking_id": string,"business_id": string,"due_at": string | null,"revision": number
                  }
                  ComputedFields: never
                  Insert: {
                    "booking_id": string,"business_id": string,"due_at"?: string | null,"revision"?: number
                  }
                  Update: {
                    "booking_id"?: string,"business_id"?: string,"due_at"?: string | null,"revision"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "booking_reminders_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: true
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "booking_reminders_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"booking_verifications": {
                  Row: {
                    "attempts": number,"business_id": string,"channel": string,"code_hash": string,"created_at": string,"destination": string,"expires_at": string,"id": string,"requester_hash": string | null,"session_expires_at": string | null,"session_hash": string | null,"verified_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"business_id": string,"channel": string,"code_hash": string,"created_at"?: string,"destination": string,"expires_at": string,"id"?: string,"requester_hash"?: string | null,"session_expires_at"?: string | null,"session_hash"?: string | null,"verified_at"?: string | null
                  }
                  Update: {
                    "attempts"?: number,"business_id"?: string,"channel"?: string,"code_hash"?: string,"created_at"?: string,"destination"?: string,"expires_at"?: string,"id"?: string,"requester_hash"?: string | null,"session_expires_at"?: string | null,"session_hash"?: string | null,"verified_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "booking_verifications_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"bookings": {
                  Row: {
                    "adjustment_note": string | null,"answers": NonNullable<Json>,"audit": NonNullable<Json>,"blocked_range": unknown,"business_id": string,"canceled_at": string | null,"confirmed_at": string | null,"created_at": string,"customer_id": string,"customer_notes": string | null,"ends_at": string | null,"hold_expires_at": string | null,"id": string,"internal_notes": string | null,"item_id": string | null,"items_snapshot": NonNullable<Json>,"local_date": string | null,"manage_token_hash": string | null,"payment_snapshot": NonNullable<Json>,"pickup_window_id": string | null,"policies_accepted_at": string | null,"price_adjustment_cents": number | null,"pricing_snapshot": NonNullable<Json>,"quantity": number,"reference": string,"staff_id": string | null,"starts_at": string | null,"status": string,"type": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "adjustment_note"?: string | null,"answers"?: NonNullable<Json>,"audit"?: NonNullable<Json>,"blocked_range"?: unknown,"business_id": string,"canceled_at"?: string | null,"confirmed_at"?: string | null,"created_at"?: string,"customer_id": string,"customer_notes"?: string | null,"ends_at"?: string | null,"hold_expires_at"?: string | null,"id"?: string,"internal_notes"?: string | null,"item_id"?: string | null,"items_snapshot"?: NonNullable<Json>,"local_date"?: string | null,"manage_token_hash"?: string | null,"payment_snapshot"?: NonNullable<Json>,"pickup_window_id"?: string | null,"policies_accepted_at"?: string | null,"price_adjustment_cents"?: number | null,"pricing_snapshot"?: NonNullable<Json>,"quantity"?: number,"reference": string,"staff_id"?: string | null,"starts_at"?: string | null,"status": string,"type": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "adjustment_note"?: string | null,"answers"?: NonNullable<Json>,"audit"?: NonNullable<Json>,"blocked_range"?: unknown,"business_id"?: string,"canceled_at"?: string | null,"confirmed_at"?: string | null,"created_at"?: string,"customer_id"?: string,"customer_notes"?: string | null,"ends_at"?: string | null,"hold_expires_at"?: string | null,"id"?: string,"internal_notes"?: string | null,"item_id"?: string | null,"items_snapshot"?: NonNullable<Json>,"local_date"?: string | null,"manage_token_hash"?: string | null,"payment_snapshot"?: NonNullable<Json>,"pickup_window_id"?: string | null,"policies_accepted_at"?: string | null,"price_adjustment_cents"?: number | null,"pricing_snapshot"?: NonNullable<Json>,"quantity"?: number,"reference"?: string,"staff_id"?: string | null,"starts_at"?: string | null,"status"?: string,"type"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "bookings_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookings_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookings_item_id_fkey"
      columns: ["item_id"]
isOneToOne: false
      referencedRelation: "catalog_items"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookings_pickup_window_id_fkey"
      columns: ["pickup_window_id"]
isOneToOne: false
      referencedRelation: "pickup_windows"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookings_staff_id_fkey"
      columns: ["staff_id"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"business_activity": {
                  Row: {
                    "action": string,"actor_email": string | null,"actor_id": string | null,"business_id": string,"created_at": string,"details": NonNullable<Json>,"id": string,"via": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_email"?: string | null,"actor_id"?: string | null,"business_id": string,"created_at"?: string,"details"?: NonNullable<Json>,"id"?: string,"via"?: string
                  }
                  Update: {
                    "action"?: string,"actor_email"?: string | null,"actor_id"?: string | null,"business_id"?: string,"created_at"?: string,"details"?: NonNullable<Json>,"id"?: string,"via"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_activity_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"business_billing": {
                  Row: {
                    "announce_attempts": number,"announce_due_at": string | null,"announce_revision": number,"billing_lapse_at": string | null,"billing_state": string,"business_id": string,"deposit_fee_bps": number,"last_locked_at": string | null,"lock_takes_site_down": boolean | null,"locked_at": string | null,"lockout_days": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "announce_attempts"?: number,"announce_due_at"?: string | null,"announce_revision"?: number,"billing_lapse_at"?: string | null,"billing_state"?: string,"business_id": string,"deposit_fee_bps"?: number,"last_locked_at"?: string | null,"lock_takes_site_down"?: boolean | null,"locked_at"?: string | null,"lockout_days"?: number | null,"updated_at"?: string
                  }
                  Update: {
                    "announce_attempts"?: number,"announce_due_at"?: string | null,"announce_revision"?: number,"billing_lapse_at"?: string | null,"billing_state"?: string,"business_id"?: string,"deposit_fee_bps"?: number,"last_locked_at"?: string | null,"lock_takes_site_down"?: boolean | null,"locked_at"?: string | null,"lockout_days"?: number | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_billing_business_id_fkey"
      columns: ["business_id"]
isOneToOne: true
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"business_members": {
                  Row: {
                    "business_id": string,"created_at": string,"id": string,"role": string,"status": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"created_at"?: string,"id"?: string,"role": string,"status"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "business_id"?: string,"created_at"?: string,"id"?: string,"role"?: string,"status"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_members_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"business_slug_history": {
                  Row: {
                    "business_id": string,"created_at": string,"old_slug": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"created_at"?: string,"old_slug": string
                  }
                  Update: {
                    "business_id"?: string,"created_at"?: string,"old_slug"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "business_slug_history_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"businesses": {
                  Row: {
                    "address": NonNullable<Json>,"booking_settings": NonNullable<Json>,"brand": NonNullable<Json>,"contact": NonNullable<Json>,"created_at": string,"created_by": string | null,"entitlements": NonNullable<Json>,"id": string,"industry": string | null,"locale": string,"name": string,"plan": string,"site": NonNullable<Json>,"slug": string,"status": string,"timezone": string,"updated_at": string,"vertical": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: NonNullable<Json>,"booking_settings"?: NonNullable<Json>,"brand"?: NonNullable<Json>,"contact"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"entitlements"?: NonNullable<Json>,"id"?: string,"industry"?: string | null,"locale"?: string,"name": string,"plan"?: string,"site"?: NonNullable<Json>,"slug": string,"status"?: string,"timezone"?: string,"updated_at"?: string,"vertical"?: string
                  }
                  Update: {
                    "address"?: NonNullable<Json>,"booking_settings"?: NonNullable<Json>,"brand"?: NonNullable<Json>,"contact"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"entitlements"?: NonNullable<Json>,"id"?: string,"industry"?: string | null,"locale"?: string,"name"?: string,"plan"?: string,"site"?: NonNullable<Json>,"slug"?: string,"status"?: string,"timezone"?: string,"updated_at"?: string,"vertical"?: string
                  }
                  Relationships: [
                    
                  ]
                },"calendar_feeds": {
                  Row: {
                    "business_id": string,"created_at": string,"created_by": string | null,"id": string,"last_fetched_at": string | null,"revoked_at": string | null,"staff_id": string | null,"token_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"last_fetched_at"?: string | null,"revoked_at"?: string | null,"staff_id"?: string | null,"token_hash": string
                  }
                  Update: {
                    "business_id"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"last_fetched_at"?: string | null,"revoked_at"?: string | null,"staff_id"?: string | null,"token_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "calendar_feeds_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "calendar_feeds_staff_id_fkey"
      columns: ["staff_id"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"catalog_categories": {
                  Row: {
                    "business_id": string,"created_at": string,"description": string | null,"id": string,"is_active": boolean,"name": string,"sort": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"created_at"?: string,"description"?: string | null,"id"?: string,"is_active"?: boolean,"name": string,"sort"?: number,"updated_at"?: string
                  }
                  Update: {
                    "business_id"?: string,"created_at"?: string,"description"?: string | null,"id"?: string,"is_active"?: boolean,"name"?: string,"sort"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "catalog_categories_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"catalog_items": {
                  Row: {
                    "approval_mode": string | null,"archived_at": string | null,"available_weekdays": (number)[] | null,"booking_mode": string,"buffer_after_min": number,"business_id": string,"category_id": string | null,"created_at": string,"custom_fields": NonNullable<Json>,"deposit": Json | null,"description": string | null,"details": Json | null,"duration_min": number | null,"featured": boolean,"id": string,"is_active": boolean,"is_visible": boolean,"kind": string,"lead_time_min": number | null,"name": string,"option_groups": NonNullable<Json>,"photos": NonNullable<Json>,"price_cents": number | null,"price_type": string,"quantity_constraints": NonNullable<Json>,"slug": string,"sort": number,"tags": (string)[],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approval_mode"?: string | null,"archived_at"?: string | null,"available_weekdays"?: (number)[] | null,"booking_mode"?: string,"buffer_after_min"?: number,"business_id": string,"category_id"?: string | null,"created_at"?: string,"custom_fields"?: NonNullable<Json>,"deposit"?: Json | null,"description"?: string | null,"details"?: Json | null,"duration_min"?: number | null,"featured"?: boolean,"id"?: string,"is_active"?: boolean,"is_visible"?: boolean,"kind"?: string,"lead_time_min"?: number | null,"name": string,"option_groups"?: NonNullable<Json>,"photos"?: NonNullable<Json>,"price_cents"?: number | null,"price_type"?: string,"quantity_constraints"?: NonNullable<Json>,"slug": string,"sort"?: number,"tags"?: (string)[],"updated_at"?: string
                  }
                  Update: {
                    "approval_mode"?: string | null,"archived_at"?: string | null,"available_weekdays"?: (number)[] | null,"booking_mode"?: string,"buffer_after_min"?: number,"business_id"?: string,"category_id"?: string | null,"created_at"?: string,"custom_fields"?: NonNullable<Json>,"deposit"?: Json | null,"description"?: string | null,"details"?: Json | null,"duration_min"?: number | null,"featured"?: boolean,"id"?: string,"is_active"?: boolean,"is_visible"?: boolean,"kind"?: string,"lead_time_min"?: number | null,"name"?: string,"option_groups"?: NonNullable<Json>,"photos"?: NonNullable<Json>,"price_cents"?: number | null,"price_type"?: string,"quantity_constraints"?: NonNullable<Json>,"slug"?: string,"sort"?: number,"tags"?: (string)[],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "catalog_items_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "catalog_items_category_id_fkey"
      columns: ["category_id","business_id"]
isOneToOne: false
      referencedRelation: "catalog_categories"
      referencedColumns: ["id","business_id"]
    }
                  ]
                },"customers": {
                  Row: {
                    "business_id": string,"created_at": string,"email": string | null,"id": string,"locale": string | null,"name": string,"notes": string | null,"phone": string | null,"phone_verified_at": string | null,"updated_at": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"created_at"?: string,"email"?: string | null,"id"?: string,"locale"?: string | null,"name": string,"notes"?: string | null,"phone"?: string | null,"phone_verified_at"?: string | null,"updated_at"?: string,"user_id"?: string | null
                  }
                  Update: {
                    "business_id"?: string,"created_at"?: string,"email"?: string | null,"id"?: string,"locale"?: string | null,"name"?: string,"notes"?: string | null,"phone"?: string | null,"phone_verified_at"?: string | null,"updated_at"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "customers_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"domains": {
                  Row: {
                    "apex_name": string | null,"business_id": string,"check_attempts": number,"checked_at": string | null,"checks_started_at": string,"claimed_until": string | null,"created_at": string,"hostname": string,"id": string,"is_primary": boolean,"kind": string,"misconfigured": boolean | null,"next_check_at": string | null,"removed_at": string | null,"updated_at": string,"vercel_added_at": string | null,"verification": NonNullable<Json>,"verified_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "apex_name"?: string | null,"business_id": string,"check_attempts"?: number,"checked_at"?: string | null,"checks_started_at"?: string,"claimed_until"?: string | null,"created_at"?: string,"hostname": string,"id"?: string,"is_primary"?: boolean,"kind"?: string,"misconfigured"?: boolean | null,"next_check_at"?: string | null,"removed_at"?: string | null,"updated_at"?: string,"vercel_added_at"?: string | null,"verification"?: NonNullable<Json>,"verified_at"?: string | null
                  }
                  Update: {
                    "apex_name"?: string | null,"business_id"?: string,"check_attempts"?: number,"checked_at"?: string | null,"checks_started_at"?: string,"claimed_until"?: string | null,"created_at"?: string,"hostname"?: string,"id"?: string,"is_primary"?: boolean,"kind"?: string,"misconfigured"?: boolean | null,"next_check_at"?: string | null,"removed_at"?: string | null,"updated_at"?: string,"vercel_added_at"?: string | null,"verification"?: NonNullable<Json>,"verified_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "domains_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"member_invites": {
                  Row: {
                    "accepted_at": string | null,"accepted_by": string | null,"business_id": string,"created_at": string,"email": string,"expires_at": string,"id": string,"invited_by": string | null,"revoked_at": string | null,"role": string,"token_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"business_id": string,"created_at"?: string,"email": string,"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"revoked_at"?: string | null,"role": string,"token_hash": string
                  }
                  Update: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"business_id"?: string,"created_at"?: string,"email"?: string,"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"revoked_at"?: string | null,"role"?: string,"token_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "member_invites_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"notification_log": {
                  Row: {
                    "attempts": number,"booking_id": string | null,"business_id": string,"channel": string,"claimed_at": string | null,"created_at": string,"error": string | null,"given_up_at": string | null,"id": string,"idempotency_key": string,"kind": string,"next_attempt_at": string | null,"params": NonNullable<Json>,"recipient": string | null,"sent_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"booking_id"?: string | null,"business_id": string,"channel"?: string,"claimed_at"?: string | null,"created_at"?: string,"error"?: string | null,"given_up_at"?: string | null,"id"?: string,"idempotency_key": string,"kind": string,"next_attempt_at"?: string | null,"params"?: NonNullable<Json>,"recipient"?: string | null,"sent_at"?: string | null
                  }
                  Update: {
                    "attempts"?: number,"booking_id"?: string | null,"business_id"?: string,"channel"?: string,"claimed_at"?: string | null,"created_at"?: string,"error"?: string | null,"given_up_at"?: string | null,"id"?: string,"idempotency_key"?: string,"kind"?: string,"next_attempt_at"?: string | null,"params"?: NonNullable<Json>,"recipient"?: string | null,"sent_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "notification_log_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notification_log_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"operators": {
                  Row: {
                    "added_at": string,"added_by": string | null,"email": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"added_by"?: string | null,"email": string
                  }
                  Update: {
                    "added_at"?: string,"added_by"?: string | null,"email"?: string
                  }
                  Relationships: [
                    
                  ]
                },"option_group_templates": {
                  Row: {
                    "business_id": string,"category_id": string | null,"created_at": string,"definition": NonNullable<Json>,"id": string,"is_active": boolean,"sort": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"category_id"?: string | null,"created_at"?: string,"definition": NonNullable<Json>,"id"?: string,"is_active"?: boolean,"sort"?: number,"updated_at"?: string
                  }
                  Update: {
                    "business_id"?: string,"category_id"?: string | null,"created_at"?: string,"definition"?: NonNullable<Json>,"id"?: string,"is_active"?: boolean,"sort"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "option_group_templates_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "option_group_templates_category_id_fkey"
      columns: ["category_id","business_id"]
isOneToOne: false
      referencedRelation: "catalog_categories"
      referencedColumns: ["id","business_id"]
    }
                  ]
                },"payment_disputes": {
                  Row: {
                    "amount_cents": number,"business_id": string,"created_at": string,"currency": string,"due_by": string | null,"id": string,"livemode": boolean,"payment_id": string,"reason": string | null,"status": string,"stripe_dispute_id": string,"stripe_synced_at": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents": number,"business_id": string,"created_at"?: string,"currency": string,"due_by"?: string | null,"id"?: string,"livemode": boolean,"payment_id": string,"reason"?: string | null,"status": string,"stripe_dispute_id": string,"stripe_synced_at": string,"updated_at"?: string
                  }
                  Update: {
                    "amount_cents"?: number,"business_id"?: string,"created_at"?: string,"currency"?: string,"due_by"?: string | null,"id"?: string,"livemode"?: boolean,"payment_id"?: string,"reason"?: string | null,"status"?: string,"stripe_dispute_id"?: string,"stripe_synced_at"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "payment_disputes_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payment_disputes_payment_id_fkey"
      columns: ["payment_id"]
isOneToOne: false
      referencedRelation: "payments"
      referencedColumns: ["id"]
    }
                  ]
                },"payments": {
                  Row: {
                    "actor": string | null,"actor_id": string | null,"amount_cents": number,"application_fee_cents": number,"application_fee_refunded_cents": number,"booking_id": string,"business_id": string,"created_at": string,"currency": string,"dispute_status": string | null,"id": string,"kind": string,"livemode": boolean,"method": string,"note": string | null,"provider": string,"reconcile_after": string,"reconcile_attempts": number,"refund_of": string | null,"refunded_cents": number,"status": string,"stripe_account_id": string | null,"stripe_charge_id": string | null,"stripe_checkout_session_id": string | null,"stripe_payment_intent_id": string | null,"stripe_refund_id": string | null,"stripe_synced_at": string | null,"unapplied_reason": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor"?: string | null,"actor_id"?: string | null,"amount_cents": number,"application_fee_cents"?: number,"application_fee_refunded_cents"?: number,"booking_id": string,"business_id": string,"created_at"?: string,"currency"?: string,"dispute_status"?: string | null,"id"?: string,"kind"?: string,"livemode"?: boolean,"method": string,"note"?: string | null,"provider": string,"reconcile_after"?: string,"reconcile_attempts"?: number,"refund_of"?: string | null,"refunded_cents"?: number,"status"?: string,"stripe_account_id"?: string | null,"stripe_charge_id"?: string | null,"stripe_checkout_session_id"?: string | null,"stripe_payment_intent_id"?: string | null,"stripe_refund_id"?: string | null,"stripe_synced_at"?: string | null,"unapplied_reason"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "actor"?: string | null,"actor_id"?: string | null,"amount_cents"?: number,"application_fee_cents"?: number,"application_fee_refunded_cents"?: number,"booking_id"?: string,"business_id"?: string,"created_at"?: string,"currency"?: string,"dispute_status"?: string | null,"id"?: string,"kind"?: string,"livemode"?: boolean,"method"?: string,"note"?: string | null,"provider"?: string,"reconcile_after"?: string,"reconcile_attempts"?: number,"refund_of"?: string | null,"refunded_cents"?: number,"status"?: string,"stripe_account_id"?: string | null,"stripe_charge_id"?: string | null,"stripe_checkout_session_id"?: string | null,"stripe_payment_intent_id"?: string | null,"stripe_refund_id"?: string | null,"stripe_synced_at"?: string | null,"unapplied_reason"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "payments_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payments_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payments_refund_of_fkey"
      columns: ["refund_of"]
isOneToOne: false
      referencedRelation: "payments"
      referencedColumns: ["id"]
    }
                  ]
                },"pickup_windows": {
                  Row: {
                    "business_id": string,"capacity": number | null,"created_at": string,"end_time": string,"id": string,"is_active": boolean,"start_time": string,"updated_at": string,"weekday": number
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"capacity"?: number | null,"created_at"?: string,"end_time": string,"id"?: string,"is_active"?: boolean,"start_time": string,"updated_at"?: string,"weekday": number
                  }
                  Update: {
                    "business_id"?: string,"capacity"?: number | null,"created_at"?: string,"end_time"?: string,"id"?: string,"is_active"?: boolean,"start_time"?: string,"updated_at"?: string,"weekday"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "pickup_windows_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"platform_activity": {
                  Row: {
                    "action": string,"actor_email": string | null,"business_id": string | null,"created_at": string,"details": NonNullable<Json>,"id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_email"?: string | null,"business_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"id"?: string
                  }
                  Update: {
                    "action"?: string,"actor_email"?: string | null,"business_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "platform_activity_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"platform_settings": {
                  Row: {
                    "alert_emails": (string)[],"billing_livemode": boolean,"contact_inbox": string,"google_sign_in": boolean | null,"id": boolean,"lead_assignees": (string)[] | null,"lock_takes_site_down": boolean,"lockout_days": number,"phone_verification": boolean,"stripe_tax": boolean,"support_email": string | null,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "alert_emails"?: (string)[],"billing_livemode"?: boolean,"contact_inbox": string,"google_sign_in"?: boolean | null,"id"?: boolean,"lead_assignees"?: (string)[] | null,"lock_takes_site_down"?: boolean,"lockout_days"?: number,"phone_verification"?: boolean,"stripe_tax"?: boolean,"support_email"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "alert_emails"?: (string)[],"billing_livemode"?: boolean,"contact_inbox"?: string,"google_sign_in"?: boolean | null,"id"?: boolean,"lead_assignees"?: (string)[] | null,"lock_takes_site_down"?: boolean,"lockout_days"?: number,"phone_verification"?: boolean,"stripe_tax"?: boolean,"support_email"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"schedules": {
                  Row: {
                    "business_id": string,"created_at": string,"end_time": string,"id": string,"staff_id": string | null,"start_time": string,"weekday": number
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"created_at"?: string,"end_time": string,"id"?: string,"staff_id"?: string | null,"start_time": string,"weekday": number
                  }
                  Update: {
                    "business_id"?: string,"created_at"?: string,"end_time"?: string,"id"?: string,"staff_id"?: string | null,"start_time"?: string,"weekday"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "schedules_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "schedules_staff_id_fkey"
      columns: ["staff_id","business_id"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id","business_id"]
    }
                  ]
                },"staff": {
                  Row: {
                    "bio": string | null,"business_id": string,"color": string,"created_at": string,"id": string,"is_active": boolean,"member_id": string | null,"name": string,"photo": string | null,"sort": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bio"?: string | null,"business_id": string,"color"?: string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"member_id"?: string | null,"name": string,"photo"?: string | null,"sort"?: number,"updated_at"?: string
                  }
                  Update: {
                    "bio"?: string | null,"business_id"?: string,"color"?: string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"member_id"?: string | null,"name"?: string,"photo"?: string | null,"sort"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "staff_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "staff_member_id_fkey"
      columns: ["member_id","business_id"]
isOneToOne: false
      referencedRelation: "business_members"
      referencedColumns: ["id","business_id"]
    }
                  ]
                },"staff_services": {
                  Row: {
                    "business_id": string,"duration_min": number | null,"item_id": string,"price_cents": number | null,"staff_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"duration_min"?: number | null,"item_id": string,"price_cents"?: number | null,"staff_id": string
                  }
                  Update: {
                    "business_id"?: string,"duration_min"?: number | null,"item_id"?: string,"price_cents"?: number | null,"staff_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "staff_services_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "staff_services_item_id_fkey"
      columns: ["item_id","business_id"]
isOneToOne: false
      referencedRelation: "catalog_items"
      referencedColumns: ["id","business_id"]
    },{
      foreignKeyName: "staff_services_staff_id_fkey"
      columns: ["staff_id","business_id"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id","business_id"]
    }
                  ]
                },"stripe_accounts": {
                  Row: {
                    "account_id": string,"business_id": string,"card_payments_status": string | null,"charges_enabled": boolean,"created_at": string,"created_by": string | null,"details_submitted": boolean,"disconnected_at": string | null,"livemode": boolean,"payouts_enabled": boolean,"requirements_due": (string)[],"synced_at": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"business_id": string,"card_payments_status"?: string | null,"charges_enabled"?: boolean,"created_at"?: string,"created_by"?: string | null,"details_submitted"?: boolean,"disconnected_at"?: string | null,"livemode"?: boolean,"payouts_enabled"?: boolean,"requirements_due"?: (string)[],"synced_at"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "account_id"?: string,"business_id"?: string,"card_payments_status"?: string | null,"charges_enabled"?: boolean,"created_at"?: string,"created_by"?: string | null,"details_submitted"?: boolean,"disconnected_at"?: string | null,"livemode"?: boolean,"payouts_enabled"?: boolean,"requirements_due"?: (string)[],"synced_at"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "stripe_accounts_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    }
                  ]
                },"time_off": {
                  Row: {
                    "business_id": string,"created_at": string,"ends_at": string,"id": string,"reason": string | null,"staff_id": string | null,"starts_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "business_id": string,"created_at"?: string,"ends_at": string,"id"?: string,"reason"?: string | null,"staff_id"?: string | null,"starts_at": string
                  }
                  Update: {
                    "business_id"?: string,"created_at"?: string,"ends_at"?: string,"id"?: string,"reason"?: string | null,"staff_id"?: string | null,"starts_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "time_off_business_id_fkey"
      columns: ["business_id"]
isOneToOne: false
      referencedRelation: "businesses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "time_off_staff_id_fkey"
      columns: ["staff_id","business_id"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id","business_id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "accept_member_invite":
{ Args: { "p_token_hash": string,"p_user_id": string }; Returns: {
              "business_id": string,"outcome": string,"role": string
            }[]
                           },
"add_operator":
{ Args: { "p_actor": string,"p_email": string }; Returns: boolean
                           },
"adjust_booking_price":
{ Args: { "p_adjust_cents": number,"p_audit": Json,"p_booking_id": string,"p_expected_status": string,"p_expected_version"?: number,"p_note": string,"p_payment": Json,"p_pricing": Json }; Returns: number
                           },
"business_team":
{ Args: { "p_business_id": string }; Returns: {
              "email": string,"joined_at": string,"name": string,"role": string,"user_id": string
            }[]
                           },
"claim_due_announcements":
{ Args: { "p_lease"?: string,"p_limit"?: number,"p_now"?: string }; Returns: {
              "attempts": number,"business_id": string,"revision": number
            }[]
                           },
"claim_due_emails":
{ Args: { "p_abandon_after"?: string,"p_limit"?: number }; Returns: {
              "attempts": number,
"booking_id": string | null,
"business_id": string,
"channel": string,
"claimed_at": string | null,
"created_at": string,
"error": string | null,
"given_up_at": string | null,
"id": string,
"idempotency_key": string,
"kind": string,
"next_attempt_at": string | null,
"params": NonNullable<Json>,
"recipient": string | null,
"sent_at": string | null
            }[]
                          SetofOptions: {
        from: "*"
        to: "notification_log"
        isOneToOne: false
        isSetofReturn: true
      } },
"claim_due_reminders":
{ Args: { "p_lease"?: string,"p_limit"?: number,"p_now"?: string }; Returns: {
              "booking_id": string,"revision": number
            }[]
                           },
"claim_email":
{ Args: { "p_abandon_after"?: string,"p_key": string }; Returns: {
              "attempts": number,
"booking_id": string | null,
"business_id": string,
"channel": string,
"claimed_at": string | null,
"created_at": string,
"error": string | null,
"given_up_at": string | null,
"id": string,
"idempotency_key": string,
"kind": string,
"next_attempt_at": string | null,
"params": NonNullable<Json>,
"recipient": string | null,
"sent_at": string | null
            }[]
                          SetofOptions: {
        from: "*"
        to: "notification_log"
        isOneToOne: false
        isSetofReturn: true
      } },
"claim_stripe_event":
{ Args: { "p_account": string,"p_id": string,"p_livemode": boolean,"p_resource_id": string,"p_resource_kind": string,"p_retry_at": string,"p_type": string }; Returns: number
                           },
"close_card_session":
{ Args: { "p": Json }; Returns: Json
                           },
"create_booking":
{ Args: { "p": Json }; Returns: string
                           },
"current_subscription_id":
{ Args: { "p_business": string,"p_livemode": boolean }; Returns: string
                           },
"due_stripe_events":
{ Args: { "p_limit"?: number,"p_livemode": boolean }; Returns: {
              "account_id": string,"id": string,"resource_id": string,"resource_kind": string,"type": string
            }[]
                           },
"expire_stale_holds":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"finish_stripe_event":
{ Args: { "p_error"?: string,"p_id": string,"p_max_attempts"?: number,"p_retry_at"?: string }; Returns: undefined
                           },
"missing_subdomains":
{ Args: { "p_limit": number,"p_root": string }; Returns: {
              "business_id": string,"hostname": string
            }[]
                           },
"operator_update_business":
{ Args: { "p_actor": string,"p_business": string,"p_patch": Json }; Returns: Json
                           },
"record_card_payment":
{ Args: { "p": Json }; Returns: Json
                           },
"record_subscription":
{ Args: { "p": Json }; Returns: Json
                           },
"rederive_billing":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"remove_operator":
{ Args: { "p_actor": string,"p_email": string }; Returns: boolean
                           },
"reorder_catalog_categories":
{ Args: { "p_business_id": string,"p_ids": (string)[] }; Returns: number
                           },
"reorder_catalog_items":
{ Args: { "p_business_id": string,"p_ids": (string)[] }; Returns: number
                           },
"reorder_staff":
{ Args: { "p_business_id": string,"p_ids": (string)[] }; Returns: number
                           },
"reschedule_booking":
{ Args: { "p_audit": Json,"p_booking_id": string,"p_buffer_min": number,"p_ends_at": string,"p_expected_version": number,"p_local_date": string,"p_staff_id": string,"p_starts_at": string }; Returns: number
                           },
"reserve_refund":
{ Args: { "p_actor": string,"p_actor_id"?: string,"p_amount": number,"p_note"?: string,"p_payment_id": string }; Returns: string
                           },
"save_business_hours":
{ Args: { "p_business_id": string,"p_rows": Json }; Returns: number
                           },
"save_staff_hours":
{ Args: { "p_business_id": string,"p_rows": Json,"p_staff_id": string }; Returns: number
                           },
"schedule_announcements":
{ Args: { "p": Json }; Returns: number
                           },
"schedule_reminders":
{ Args: { "p": Json }; Returns: number
                           },
"settle_dispute":
{ Args: { "p": Json }; Returns: Json
                           },
"settle_refund":
{ Args: { "p": Json }; Returns: Json
                           },
"sync_billing_locks":
{ Args: { "p_business"?: string,"p_now"?: string }; Returns: {
              "business_id": string,"locked": boolean
            }[]
                           },
"transition_booking":
{ Args: { "p_audit": Json,"p_booking_id": string,"p_expected_status": string,"p_expected_version"?: number,"p_payment"?: Json,"p_to_status": string }; Returns: number
                           },
"unapplied_refunds_due":
{ Args: { "p_limit"?: number,"p_livemode": boolean,"p_max_failures"?: number }; Returns: {
              "booking_id": string,"business_id": string,"due_cents": number,"payment_id": string,"payment_intent_id": string,"stripe_account_id": string,"unapplied_reason": string
            }[]
                           },
"update_platform_settings":
{ Args: { "p_actor": string,"p_patch": Json }; Returns: {
              "alert_emails": (string)[],
"billing_livemode": boolean,
"contact_inbox": string,
"google_sign_in": boolean | null,
"id": boolean,
"lead_assignees": (string)[] | null,
"lock_takes_site_down": boolean,
"lockout_days": number,
"phone_verification": boolean,
"stripe_tax": boolean,
"support_email": string | null,
"updated_at": string,
"updated_by": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "platform_settings"
        isOneToOne: true
        isSetofReturn: false
      } },
"update_team_member":
{ Args: { "p_business_id": string,"p_role": string,"p_user_id": string }; Returns: string
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "inscrivo": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
