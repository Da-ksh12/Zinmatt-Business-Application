export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      activity_logs: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          detail: string | null
          entity_id: string | null
          entity_name: string | null
          entity_type: string
          id: string
          organization_id: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          detail?: string | null
          entity_id?: string | null
          entity_name?: string | null
          entity_type: string
          id?: string
          organization_id: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          detail?: string | null
          entity_id?: string | null
          entity_name?: string | null
          entity_type?: string
          id?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_logs_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activity_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      associate_current_webinar: {
        Row: {
          selected_at: string
          user_id: string
          webinar_id: string | null
        }
        Insert: {
          selected_at?: string
          user_id: string
          webinar_id?: string | null
        }
        Update: {
          selected_at?: string
          user_id?: string
          webinar_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "associate_current_webinar_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "associate_current_webinar_webinar_id_fkey"
            columns: ["webinar_id"]
            isOneToOne: false
            referencedRelation: "webinars"
            referencedColumns: ["id"]
          },
        ]
      }
      associate_profiles: {
        Row: {
          availability: Json
          bio: string | null
          cover_url: string | null
          created_at: string
          date_of_birth: string | null
          employee_code: string | null
          experience_years: number | null
          gender: string | null
          joined_date: string
          location: string | null
          org_unit_id: string | null
          socials: Json
          tagline: string | null
          updated_at: string
          user_id: string
          work_area: string | null
        }
        Insert: {
          availability?: Json
          bio?: string | null
          cover_url?: string | null
          created_at?: string
          date_of_birth?: string | null
          employee_code?: string | null
          experience_years?: number | null
          gender?: string | null
          joined_date?: string
          location?: string | null
          org_unit_id?: string | null
          socials?: Json
          tagline?: string | null
          updated_at?: string
          user_id: string
          work_area?: string | null
        }
        Update: {
          availability?: Json
          bio?: string | null
          cover_url?: string | null
          created_at?: string
          date_of_birth?: string | null
          employee_code?: string | null
          experience_years?: number | null
          gender?: string | null
          joined_date?: string
          location?: string | null
          org_unit_id?: string | null
          socials?: Json
          tagline?: string | null
          updated_at?: string
          user_id?: string
          work_area?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "associate_profiles_org_unit_id_fkey"
            columns: ["org_unit_id"]
            isOneToOne: false
            referencedRelation: "org_units"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "associate_profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      attachments: {
        Row: {
          bucket_id: string
          created_at: string
          entity_id: string
          entity_type: string
          file_name: string
          file_size_bytes: number | null
          id: string
          mime_type: string | null
          organization_id: string
          storage_path: string
          uploaded_by: string | null
        }
        Insert: {
          bucket_id: string
          created_at?: string
          entity_id: string
          entity_type: string
          file_name: string
          file_size_bytes?: number | null
          id?: string
          mime_type?: string | null
          organization_id: string
          storage_path: string
          uploaded_by?: string | null
        }
        Update: {
          bucket_id?: string
          created_at?: string
          entity_id?: string
          entity_type?: string
          file_name?: string
          file_size_bytes?: number | null
          id?: string
          mime_type?: string | null
          organization_id?: string
          storage_path?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attachments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attachments_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          id: string
          new_values: Json | null
          old_values: Json | null
          organization_id: string | null
          record_id: string | null
          table_name: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          id?: string
          new_values?: Json | null
          old_values?: Json | null
          organization_id?: string | null
          record_id?: string | null
          table_name: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          id?: string
          new_values?: Json | null
          old_values?: Json | null
          organization_id?: string | null
          record_id?: string | null
          table_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      batches: {
        Row: {
          course_id: string
          created_at: string
          end_date: string | null
          id: string
          mentor_user_id: string | null
          name: string
          start_date: string | null
        }
        Insert: {
          course_id: string
          created_at?: string
          end_date?: string | null
          id?: string
          mentor_user_id?: string | null
          name: string
          start_date?: string | null
        }
        Update: {
          course_id?: string
          created_at?: string
          end_date?: string | null
          id?: string
          mentor_user_id?: string | null
          name?: string
          start_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "batches_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "batches_mentor_user_id_fkey"
            columns: ["mentor_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      bill_items: {
        Row: {
          amount: number | null
          bill_id: string
          description: string
          detail: string | null
          id: string
          position: number
          qty: number
          unit_price: number
        }
        Insert: {
          amount?: number | null
          bill_id: string
          description: string
          detail?: string | null
          id?: string
          position: number
          qty?: number
          unit_price?: number
        }
        Update: {
          amount?: number | null
          bill_id?: string
          description?: string
          detail?: string | null
          id?: string
          position?: number
          qty?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "bill_items_bill_id_fkey"
            columns: ["bill_id"]
            isOneToOne: false
            referencedRelation: "bills"
            referencedColumns: ["id"]
          },
        ]
      }
      bills: {
        Row: {
          created_at: string
          created_by: string | null
          discount: number
          due_date: string | null
          id: string
          include_student_details: boolean
          invoice_date: string
          invoice_number: string
          notes: string | null
          organization_id: string
          payment_terms: string | null
          status: Database["public"]["Enums"]["bill_status"]
          student_course_id: string
          subtotal: number
          total: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          discount?: number
          due_date?: string | null
          id?: string
          include_student_details?: boolean
          invoice_date?: string
          invoice_number: string
          notes?: string | null
          organization_id: string
          payment_terms?: string | null
          status?: Database["public"]["Enums"]["bill_status"]
          student_course_id: string
          subtotal?: number
          total?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          discount?: number
          due_date?: string | null
          id?: string
          include_student_details?: boolean
          invoice_date?: string
          invoice_number?: string
          notes?: string | null
          organization_id?: string
          payment_terms?: string | null
          status?: Database["public"]["Enums"]["bill_status"]
          student_course_id?: string
          subtotal?: number
          total?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bills_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bills_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bills_student_course_id_fkey"
            columns: ["student_course_id"]
            isOneToOne: false
            referencedRelation: "student_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      call_attempts: {
        Row: {
          associate_id: string
          attempted_at: string
          call_id: string | null
          id: string
          lead_id: string
          notes: string | null
          outcome: Database["public"]["Enums"]["call_outcome"]
          queue_id: string | null
        }
        Insert: {
          associate_id: string
          attempted_at?: string
          call_id?: string | null
          id?: string
          lead_id: string
          notes?: string | null
          outcome: Database["public"]["Enums"]["call_outcome"]
          queue_id?: string | null
        }
        Update: {
          associate_id?: string
          attempted_at?: string
          call_id?: string | null
          id?: string
          lead_id?: string
          notes?: string | null
          outcome?: Database["public"]["Enums"]["call_outcome"]
          queue_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "call_attempts_associate_id_fkey"
            columns: ["associate_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_attempts_call_id_fkey"
            columns: ["call_id"]
            isOneToOne: false
            referencedRelation: "calls"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_attempts_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_attempts_queue_id_fkey"
            columns: ["queue_id"]
            isOneToOne: false
            referencedRelation: "call_queue"
            referencedColumns: ["id"]
          },
        ]
      }
      call_lists: {
        Row: {
          created_at: string
          created_by: string | null
          filter: Json
          id: string
          name: string
          organization_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          filter?: Json
          id?: string
          name: string
          organization_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          filter?: Json
          id?: string
          name?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "call_lists_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_lists_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      call_queue: {
        Row: {
          associate_id: string
          call_list_id: string | null
          completed_at: string | null
          created_at: string
          id: string
          lead_id: string
          position: number
          started_at: string | null
          status: Database["public"]["Enums"]["call_queue_status"]
        }
        Insert: {
          associate_id: string
          call_list_id?: string | null
          completed_at?: string | null
          created_at?: string
          id?: string
          lead_id: string
          position: number
          started_at?: string | null
          status?: Database["public"]["Enums"]["call_queue_status"]
        }
        Update: {
          associate_id?: string
          call_list_id?: string | null
          completed_at?: string | null
          created_at?: string
          id?: string
          lead_id?: string
          position?: number
          started_at?: string | null
          status?: Database["public"]["Enums"]["call_queue_status"]
        }
        Relationships: [
          {
            foreignKeyName: "call_queue_associate_id_fkey"
            columns: ["associate_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_queue_call_list_id_fkey"
            columns: ["call_list_id"]
            isOneToOne: false
            referencedRelation: "call_lists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_queue_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      calls: {
        Row: {
          created_at: string
          direction: Database["public"]["Enums"]["call_direction"]
          duration_seconds: number | null
          ended_at: string | null
          from_number: string | null
          id: string
          provider: string | null
          provider_call_id: string | null
          recording_url: string | null
          started_at: string | null
          to_number: string | null
        }
        Insert: {
          created_at?: string
          direction?: Database["public"]["Enums"]["call_direction"]
          duration_seconds?: number | null
          ended_at?: string | null
          from_number?: string | null
          id?: string
          provider?: string | null
          provider_call_id?: string | null
          recording_url?: string | null
          started_at?: string | null
          to_number?: string | null
        }
        Update: {
          created_at?: string
          direction?: Database["public"]["Enums"]["call_direction"]
          duration_seconds?: number | null
          ended_at?: string | null
          from_number?: string | null
          id?: string
          provider?: string | null
          provider_call_id?: string | null
          recording_url?: string | null
          started_at?: string | null
          to_number?: string | null
        }
        Relationships: []
      }
      commission_rules: {
        Row: {
          associate_id: string | null
          basis: Database["public"]["Enums"]["commission_basis"]
          course_id: string | null
          created_at: string
          created_by: string | null
          effective_from: string
          effective_to: string | null
          id: string
          is_active: boolean
          max_amount: number | null
          min_amount: number | null
          name: string
          organization_id: string
          priority: number
          rate: number
          trigger_event: Database["public"]["Enums"]["commission_trigger"]
          updated_at: string
        }
        Insert: {
          associate_id?: string | null
          basis?: Database["public"]["Enums"]["commission_basis"]
          course_id?: string | null
          created_at?: string
          created_by?: string | null
          effective_from?: string
          effective_to?: string | null
          id?: string
          is_active?: boolean
          max_amount?: number | null
          min_amount?: number | null
          name: string
          organization_id: string
          priority?: number
          rate: number
          trigger_event?: Database["public"]["Enums"]["commission_trigger"]
          updated_at?: string
        }
        Update: {
          associate_id?: string | null
          basis?: Database["public"]["Enums"]["commission_basis"]
          course_id?: string | null
          created_at?: string
          created_by?: string | null
          effective_from?: string
          effective_to?: string | null
          id?: string
          is_active?: boolean
          max_amount?: number | null
          min_amount?: number | null
          name?: string
          organization_id?: string
          priority?: number
          rate?: number
          trigger_event?: Database["public"]["Enums"]["commission_trigger"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "commission_rules_associate_id_fkey"
            columns: ["associate_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commission_rules_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commission_rules_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commission_rules_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      commission_transactions: {
        Row: {
          amount: number
          commission_id: string
          created_at: string
          created_by: string | null
          id: string
          notes: string | null
          type: string
        }
        Insert: {
          amount: number
          commission_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          type: string
        }
        Update: {
          amount?: number
          commission_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "commission_transactions_commission_id_fkey"
            columns: ["commission_id"]
            isOneToOne: false
            referencedRelation: "commissions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commission_transactions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      commissions: {
        Row: {
          amount: number
          associate_id: string
          basis_amount: number
          created_at: string
          id: string
          organization_id: string
          payment_id: string | null
          rule_id: string | null
          status: Database["public"]["Enums"]["commission_status"]
          student_course_id: string
          updated_at: string
        }
        Insert: {
          amount: number
          associate_id: string
          basis_amount: number
          created_at?: string
          id?: string
          organization_id: string
          payment_id?: string | null
          rule_id?: string | null
          status?: Database["public"]["Enums"]["commission_status"]
          student_course_id: string
          updated_at?: string
        }
        Update: {
          amount?: number
          associate_id?: string
          basis_amount?: number
          created_at?: string
          id?: string
          organization_id?: string
          payment_id?: string | null
          rule_id?: string | null
          status?: Database["public"]["Enums"]["commission_status"]
          student_course_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "commissions_associate_id_fkey"
            columns: ["associate_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commissions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commissions_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commissions_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "commission_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commissions_student_course_id_fkey"
            columns: ["student_course_id"]
            isOneToOne: false
            referencedRelation: "student_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      course_curriculum_modules: {
        Row: {
          course_id: string
          id: string
          position: number
          sessions_total: number
          title: string
        }
        Insert: {
          course_id: string
          id?: string
          position: number
          sessions_total?: number
          title: string
        }
        Update: {
          course_id?: string
          id?: string
          position?: number
          sessions_total?: number
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "course_curriculum_modules_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
        ]
      }
      courses: {
        Row: {
          created_at: string
          default_fee: number
          duration_weeks: number
          id: string
          is_active: boolean
          mode: Database["public"]["Enums"]["webinar_mode"]
          name: string
          organization_id: string
          tier: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          default_fee?: number
          duration_weeks?: number
          id?: string
          is_active?: boolean
          mode?: Database["public"]["Enums"]["webinar_mode"]
          name: string
          organization_id: string
          tier?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          default_fee?: number
          duration_weeks?: number
          id?: string
          is_active?: boolean
          mode?: Database["public"]["Enums"]["webinar_mode"]
          name?: string
          organization_id?: string
          tier?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "courses_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      followups: {
        Row: {
          associate_id: string
          completed_at: string | null
          created_at: string
          created_by: string | null
          id: string
          lead_id: string | null
          notes: string | null
          organization_id: string
          priority: Database["public"]["Enums"]["followup_priority"]
          reason: string
          scheduled_at: string
          status: Database["public"]["Enums"]["followup_status"]
          student_id: string | null
          updated_at: string
        }
        Insert: {
          associate_id: string
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          lead_id?: string | null
          notes?: string | null
          organization_id: string
          priority?: Database["public"]["Enums"]["followup_priority"]
          reason: string
          scheduled_at: string
          status?: Database["public"]["Enums"]["followup_status"]
          student_id?: string | null
          updated_at?: string
        }
        Update: {
          associate_id?: string
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          lead_id?: string | null
          notes?: string | null
          organization_id?: string
          priority?: Database["public"]["Enums"]["followup_priority"]
          reason?: string
          scheduled_at?: string
          status?: Database["public"]["Enums"]["followup_status"]
          student_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "followups_associate_id_fkey"
            columns: ["associate_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "followups_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "followups_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "followups_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "followups_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
        ]
      }
      franchise_profiles: {
        Row: {
          address: string | null
          contact_email: string | null
          contact_phone: string | null
          created_at: string
          org_unit_id: string
          owner_user_id: string | null
          updated_at: string
        }
        Insert: {
          address?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          created_at?: string
          org_unit_id: string
          owner_user_id?: string | null
          updated_at?: string
        }
        Update: {
          address?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          created_at?: string
          org_unit_id?: string
          owner_user_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "franchise_profiles_org_unit_id_fkey"
            columns: ["org_unit_id"]
            isOneToOne: true
            referencedRelation: "org_units"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "franchise_profiles_owner_user_id_fkey"
            columns: ["owner_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      installments: {
        Row: {
          amount: number
          created_at: string
          due_date: string
          id: string
          label: string
          paid_at: string | null
          payment_plan_id: string
          position: number
          status: Database["public"]["Enums"]["installment_status"]
        }
        Insert: {
          amount: number
          created_at?: string
          due_date: string
          id?: string
          label: string
          paid_at?: string | null
          payment_plan_id: string
          position: number
          status?: Database["public"]["Enums"]["installment_status"]
        }
        Update: {
          amount?: number
          created_at?: string
          due_date?: string
          id?: string
          label?: string
          paid_at?: string | null
          payment_plan_id?: string
          position?: number
          status?: Database["public"]["Enums"]["installment_status"]
        }
        Relationships: [
          {
            foreignKeyName: "installments_payment_plan_id_fkey"
            columns: ["payment_plan_id"]
            isOneToOne: false
            referencedRelation: "payment_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      invitations: {
        Row: {
          accepted_at: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string | null
          org_unit_id: string | null
          organization_id: string
          role: Database["public"]["Enums"]["app_role"]
          status: Database["public"]["Enums"]["invitation_status"]
          token_hash: string
        }
        Insert: {
          accepted_at?: string | null
          created_at?: string
          email: string
          expires_at: string
          id?: string
          invited_by?: string | null
          org_unit_id?: string | null
          organization_id: string
          role: Database["public"]["Enums"]["app_role"]
          status?: Database["public"]["Enums"]["invitation_status"]
          token_hash: string
        }
        Update: {
          accepted_at?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          org_unit_id?: string | null
          organization_id?: string
          role?: Database["public"]["Enums"]["app_role"]
          status?: Database["public"]["Enums"]["invitation_status"]
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "invitations_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitations_org_unit_id_fkey"
            columns: ["org_unit_id"]
            isOneToOne: false
            referencedRelation: "org_units"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitations_role_fkey"
            columns: ["role"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["name"]
          },
        ]
      }
      lead_assignments: {
        Row: {
          assigned_at: string
          assigned_by: string | null
          assigned_to: string
          id: string
          lead_id: string
          unassigned_at: string | null
        }
        Insert: {
          assigned_at?: string
          assigned_by?: string | null
          assigned_to: string
          id?: string
          lead_id: string
          unassigned_at?: string | null
        }
        Update: {
          assigned_at?: string
          assigned_by?: string | null
          assigned_to?: string
          id?: string
          lead_id?: string
          unassigned_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lead_assignments_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_assignments_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_assignments_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_import_rows: {
        Row: {
          campaign: string | null
          created_at: string
          created_lead_id: string | null
          email: string | null
          error: string | null
          existing_lead_id: string | null
          id: string
          import_id: string
          name: string | null
          phone: string | null
          phone_normalized: string | null
          raw: Json
          row_number: number
          source_id: string | null
          status: Database["public"]["Enums"]["lead_import_row_status"]
        }
        Insert: {
          campaign?: string | null
          created_at?: string
          created_lead_id?: string | null
          email?: string | null
          error?: string | null
          existing_lead_id?: string | null
          id?: string
          import_id: string
          name?: string | null
          phone?: string | null
          phone_normalized?: string | null
          raw: Json
          row_number: number
          source_id?: string | null
          status?: Database["public"]["Enums"]["lead_import_row_status"]
        }
        Update: {
          campaign?: string | null
          created_at?: string
          created_lead_id?: string | null
          email?: string | null
          error?: string | null
          existing_lead_id?: string | null
          id?: string
          import_id?: string
          name?: string | null
          phone?: string | null
          phone_normalized?: string | null
          raw?: Json
          row_number?: number
          source_id?: string | null
          status?: Database["public"]["Enums"]["lead_import_row_status"]
        }
        Relationships: [
          {
            foreignKeyName: "lead_import_rows_created_lead_id_fkey"
            columns: ["created_lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_import_rows_existing_lead_id_fkey"
            columns: ["existing_lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_import_rows_import_id_fkey"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "lead_imports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_import_rows_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "lead_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_imports: {
        Row: {
          completed_at: string | null
          created_at: string
          created_rows: number
          duplicate_rows: number
          error_summary: string | null
          filename: string
          id: string
          invalid_rows: number
          organization_id: string
          status: Database["public"]["Enums"]["lead_import_status"]
          total_rows: number
          uploaded_by: string | null
          valid_rows: number
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          created_rows?: number
          duplicate_rows?: number
          error_summary?: string | null
          filename: string
          id?: string
          invalid_rows?: number
          organization_id: string
          status?: Database["public"]["Enums"]["lead_import_status"]
          total_rows?: number
          uploaded_by?: string | null
          valid_rows?: number
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          created_rows?: number
          duplicate_rows?: number
          error_summary?: string | null
          filename?: string
          id?: string
          invalid_rows?: number
          organization_id?: string
          status?: Database["public"]["Enums"]["lead_import_status"]
          total_rows?: number
          uploaded_by?: string | null
          valid_rows?: number
        }
        Relationships: [
          {
            foreignKeyName: "lead_imports_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_imports_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_notes: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          id: string
          lead_id: string
        }
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          id?: string
          lead_id: string
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          id?: string
          lead_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_notes_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_notes_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_sources: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          name: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
        }
        Relationships: []
      }
      lead_status_transitions: {
        Row: {
          from_status: Database["public"]["Enums"]["lead_status"]
          to_status: Database["public"]["Enums"]["lead_status"]
        }
        Insert: {
          from_status: Database["public"]["Enums"]["lead_status"]
          to_status: Database["public"]["Enums"]["lead_status"]
        }
        Update: {
          from_status?: Database["public"]["Enums"]["lead_status"]
          to_status?: Database["public"]["Enums"]["lead_status"]
        }
        Relationships: []
      }
      lead_tags: {
        Row: {
          lead_id: string
          tag_id: string
        }
        Insert: {
          lead_id: string
          tag_id: string
        }
        Update: {
          lead_id?: string
          tag_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_tags_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_tags_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: false
            referencedRelation: "tags"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          ad_id: string | null
          ad_name: string | null
          assigned_to: string | null
          batch: string | null
          call_attempts: number
          campaign: string | null
          campaign_id: string | null
          community_joined: boolean
          community_joined_at: string | null
          converted_at: string | null
          converted_by: string | null
          converted_student_id: string | null
          created_at: string
          created_by: string | null
          email: string | null
          id: string
          last_activity_at: string | null
          last_contact_at: string | null
          lost_reason: string | null
          name: string
          next_follow_up_at: string | null
          org_unit_id: string | null
          organization_id: string
          phone: string
          phone_normalized: string | null
          source_id: string | null
          source_reference: string | null
          status: Database["public"]["Enums"]["lead_status"]
          temperature: Database["public"]["Enums"]["lead_temperature"]
          updated_at: string
          webinar_id: string | null
        }
        Insert: {
          ad_id?: string | null
          ad_name?: string | null
          assigned_to?: string | null
          batch?: string | null
          call_attempts?: number
          campaign?: string | null
          campaign_id?: string | null
          community_joined?: boolean
          community_joined_at?: string | null
          converted_at?: string | null
          converted_by?: string | null
          converted_student_id?: string | null
          created_at?: string
          created_by?: string | null
          email?: string | null
          id?: string
          last_activity_at?: string | null
          last_contact_at?: string | null
          lost_reason?: string | null
          name: string
          next_follow_up_at?: string | null
          org_unit_id?: string | null
          organization_id: string
          phone: string
          phone_normalized?: string | null
          source_id?: string | null
          source_reference?: string | null
          status?: Database["public"]["Enums"]["lead_status"]
          temperature?: Database["public"]["Enums"]["lead_temperature"]
          updated_at?: string
          webinar_id?: string | null
        }
        Update: {
          ad_id?: string | null
          ad_name?: string | null
          assigned_to?: string | null
          batch?: string | null
          call_attempts?: number
          campaign?: string | null
          campaign_id?: string | null
          community_joined?: boolean
          community_joined_at?: string | null
          converted_at?: string | null
          converted_by?: string | null
          converted_student_id?: string | null
          created_at?: string
          created_by?: string | null
          email?: string | null
          id?: string
          last_activity_at?: string | null
          last_contact_at?: string | null
          lost_reason?: string | null
          name?: string
          next_follow_up_at?: string | null
          org_unit_id?: string | null
          organization_id?: string
          phone?: string
          phone_normalized?: string | null
          source_id?: string | null
          source_reference?: string | null
          status?: Database["public"]["Enums"]["lead_status"]
          temperature?: Database["public"]["Enums"]["lead_temperature"]
          updated_at?: string
          webinar_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "leads_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_converted_by_fkey"
            columns: ["converted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_converted_student_id_fkey"
            columns: ["converted_student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_org_unit_id_fkey"
            columns: ["org_unit_id"]
            isOneToOne: false
            referencedRelation: "org_units"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "lead_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_webinar_id_fkey"
            columns: ["webinar_id"]
            isOneToOne: false
            referencedRelation: "webinars"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_preferences: {
        Row: {
          channel: Database["public"]["Enums"]["notification_channel"]
          enabled: boolean
          event_type: string
          user_id: string
        }
        Insert: {
          channel: Database["public"]["Enums"]["notification_channel"]
          enabled?: boolean
          event_type: string
          user_id: string
        }
        Update: {
          channel?: Database["public"]["Enums"]["notification_channel"]
          enabled?: boolean
          event_type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_preferences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          entity_id: string | null
          entity_type: string | null
          id: string
          organization_id: string
          read_at: string | null
          status: Database["public"]["Enums"]["notification_status"]
          title: string
          type: string
          user_id: string
        }
        Insert: {
          body?: string | null
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          organization_id: string
          read_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          title: string
          type: string
          user_id: string
        }
        Update: {
          body?: string | null
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          organization_id?: string
          read_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      org_units: {
        Row: {
          code: string | null
          created_at: string
          id: string
          is_active: boolean
          name: string
          node_type: Database["public"]["Enums"]["org_node_type"]
          organization_id: string
          parent_id: string | null
          updated_at: string
        }
        Insert: {
          code?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          node_type: Database["public"]["Enums"]["org_node_type"]
          organization_id: string
          parent_id?: string | null
          updated_at?: string
        }
        Update: {
          code?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          node_type?: Database["public"]["Enums"]["org_node_type"]
          organization_id?: string
          parent_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "org_units_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "org_units_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "org_units"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_members: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          org_unit_id: string | null
          organization_id: string
          role: Database["public"]["Enums"]["app_role"]
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          org_unit_id?: string | null
          organization_id: string
          role: Database["public"]["Enums"]["app_role"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          org_unit_id?: string | null
          organization_id?: string
          role?: Database["public"]["Enums"]["app_role"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_members_org_unit_id_fkey"
            columns: ["org_unit_id"]
            isOneToOne: false
            referencedRelation: "org_units"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "organization_members_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "organization_members_role_fkey"
            columns: ["role"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["name"]
          },
          {
            foreignKeyName: "organization_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          name: string
          slug: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          slug?: string
          updated_at?: string
        }
        Relationships: []
      }
      payment_plans: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          status: Database["public"]["Enums"]["payment_plan_status"]
          student_course_id: string
          total_amount: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          status?: Database["public"]["Enums"]["payment_plan_status"]
          student_course_id: string
          total_amount: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          status?: Database["public"]["Enums"]["payment_plan_status"]
          student_course_id?: string
          total_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_plans_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_plans_student_course_id_fkey"
            columns: ["student_course_id"]
            isOneToOne: true
            referencedRelation: "student_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_transactions: {
        Row: {
          amount: number
          created_at: string
          id: string
          payment_id: string
          provider: string | null
          provider_reference: string | null
          raw_response: Json | null
          status: Database["public"]["Enums"]["payment_transaction_status"]
        }
        Insert: {
          amount: number
          created_at?: string
          id?: string
          payment_id: string
          provider?: string | null
          provider_reference?: string | null
          raw_response?: Json | null
          status: Database["public"]["Enums"]["payment_transaction_status"]
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          payment_id?: string
          provider?: string | null
          provider_reference?: string | null
          raw_response?: Json | null
          status?: Database["public"]["Enums"]["payment_transaction_status"]
        }
        Relationships: [
          {
            foreignKeyName: "payment_transactions_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          created_at: string
          id: string
          installment_id: string | null
          method: Database["public"]["Enums"]["payment_method"]
          occurred_at: string
          recorded_by: string | null
          reference: string | null
          status: Database["public"]["Enums"]["payment_transaction_status"]
          student_course_id: string
        }
        Insert: {
          amount: number
          created_at?: string
          id?: string
          installment_id?: string | null
          method: Database["public"]["Enums"]["payment_method"]
          occurred_at?: string
          recorded_by?: string | null
          reference?: string | null
          status?: Database["public"]["Enums"]["payment_transaction_status"]
          student_course_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          installment_id?: string | null
          method?: Database["public"]["Enums"]["payment_method"]
          occurred_at?: string
          recorded_by?: string | null
          reference?: string | null
          status?: Database["public"]["Enums"]["payment_transaction_status"]
          student_course_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_installment_id_fkey"
            columns: ["installment_id"]
            isOneToOne: false
            referencedRelation: "installments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_recorded_by_fkey"
            columns: ["recorded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_student_course_id_fkey"
            columns: ["student_course_id"]
            isOneToOne: false
            referencedRelation: "student_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      permissions: {
        Row: {
          category: string
          key: string
          label: string
        }
        Insert: {
          category: string
          key: string
          label: string
        }
        Update: {
          category?: string
          key?: string
          label?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          email: string | null
          full_name: string
          id: string
          is_active: boolean
          last_login_at: string | null
          phone: string | null
          status: Database["public"]["Enums"]["profile_status"]
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          email?: string | null
          full_name: string
          id: string
          is_active?: boolean
          last_login_at?: string | null
          phone?: string | null
          status?: Database["public"]["Enums"]["profile_status"]
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          email?: string | null
          full_name?: string
          id?: string
          is_active?: boolean
          last_login_at?: string | null
          phone?: string | null
          status?: Database["public"]["Enums"]["profile_status"]
          updated_at?: string
        }
        Relationships: []
      }
      refunds: {
        Row: {
          amount: number
          created_at: string
          id: string
          payment_id: string
          reason: string | null
          refunded_at: string | null
          refunded_by: string | null
          status: Database["public"]["Enums"]["payment_transaction_status"]
        }
        Insert: {
          amount: number
          created_at?: string
          id?: string
          payment_id: string
          reason?: string | null
          refunded_at?: string | null
          refunded_by?: string | null
          status?: Database["public"]["Enums"]["payment_transaction_status"]
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          payment_id?: string
          reason?: string | null
          refunded_at?: string | null
          refunded_by?: string | null
          status?: Database["public"]["Enums"]["payment_transaction_status"]
        }
        Relationships: [
          {
            foreignKeyName: "refunds_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_refunded_by_fkey"
            columns: ["refunded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      registration_status_transitions: {
        Row: {
          from_status: Database["public"]["Enums"]["registration_status"]
          to_status: Database["public"]["Enums"]["registration_status"]
        }
        Insert: {
          from_status: Database["public"]["Enums"]["registration_status"]
          to_status: Database["public"]["Enums"]["registration_status"]
        }
        Update: {
          from_status?: Database["public"]["Enums"]["registration_status"]
          to_status?: Database["public"]["Enums"]["registration_status"]
        }
        Relationships: []
      }
      role_permissions: {
        Row: {
          permission_key: string
          role: Database["public"]["Enums"]["app_role"]
        }
        Insert: {
          permission_key: string
          role: Database["public"]["Enums"]["app_role"]
        }
        Update: {
          permission_key?: string
          role?: Database["public"]["Enums"]["app_role"]
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "role_permissions_role_fkey"
            columns: ["role"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["name"]
          },
        ]
      }
      roles: {
        Row: {
          description: string | null
          label: string
          level: number
          name: Database["public"]["Enums"]["app_role"]
        }
        Insert: {
          description?: string | null
          label: string
          level: number
          name: Database["public"]["Enums"]["app_role"]
        }
        Update: {
          description?: string | null
          label?: string
          level?: number
          name?: Database["public"]["Enums"]["app_role"]
        }
        Relationships: []
      }
      student_courses: {
        Row: {
          amount_paid: number
          batch_id: string | null
          course_fee: number
          course_id: string
          created_at: string
          enrolled_at: string
          id: string
          progress_percent: number
          status: Database["public"]["Enums"]["student_status"]
          student_id: string
          updated_at: string
        }
        Insert: {
          amount_paid?: number
          batch_id?: string | null
          course_fee: number
          course_id: string
          created_at?: string
          enrolled_at?: string
          id?: string
          progress_percent?: number
          status?: Database["public"]["Enums"]["student_status"]
          student_id: string
          updated_at?: string
        }
        Update: {
          amount_paid?: number
          batch_id?: string | null
          course_fee?: number
          course_id?: string
          created_at?: string
          enrolled_at?: string
          id?: string
          progress_percent?: number
          status?: Database["public"]["Enums"]["student_status"]
          student_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "student_courses_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "student_courses_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "student_courses_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
        ]
      }
      student_progress: {
        Row: {
          completed_at: string | null
          id: string
          module_id: string
          sessions_attended: number
          student_course_id: string
          updated_at: string
        }
        Insert: {
          completed_at?: string | null
          id?: string
          module_id: string
          sessions_attended?: number
          student_course_id: string
          updated_at?: string
        }
        Update: {
          completed_at?: string | null
          id?: string
          module_id?: string
          sessions_attended?: number
          student_course_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "student_progress_module_id_fkey"
            columns: ["module_id"]
            isOneToOne: false
            referencedRelation: "course_curriculum_modules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "student_progress_student_course_id_fkey"
            columns: ["student_course_id"]
            isOneToOne: false
            referencedRelation: "student_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      students: {
        Row: {
          associate_id: string | null
          created_at: string
          email: string | null
          id: string
          name: string
          notes: string | null
          org_unit_id: string | null
          organization_id: string
          phone: string
          source_lead_id: string | null
          status: Database["public"]["Enums"]["student_status"]
          updated_at: string
        }
        Insert: {
          associate_id?: string | null
          created_at?: string
          email?: string | null
          id?: string
          name: string
          notes?: string | null
          org_unit_id?: string | null
          organization_id: string
          phone: string
          source_lead_id?: string | null
          status?: Database["public"]["Enums"]["student_status"]
          updated_at?: string
        }
        Update: {
          associate_id?: string | null
          created_at?: string
          email?: string | null
          id?: string
          name?: string
          notes?: string | null
          org_unit_id?: string | null
          organization_id?: string
          phone?: string
          source_lead_id?: string | null
          status?: Database["public"]["Enums"]["student_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "students_associate_id_fkey"
            columns: ["associate_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "students_org_unit_id_fkey"
            columns: ["org_unit_id"]
            isOneToOne: false
            referencedRelation: "org_units"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "students_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "students_source_lead_id_fkey"
            columns: ["source_lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      sub_franchise_profiles: {
        Row: {
          address: string | null
          contact_email: string | null
          contact_phone: string | null
          created_at: string
          org_unit_id: string
          owner_user_id: string | null
          updated_at: string
        }
        Insert: {
          address?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          created_at?: string
          org_unit_id: string
          owner_user_id?: string | null
          updated_at?: string
        }
        Update: {
          address?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          created_at?: string
          org_unit_id?: string
          owner_user_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sub_franchise_profiles_org_unit_id_fkey"
            columns: ["org_unit_id"]
            isOneToOne: true
            referencedRelation: "org_units"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sub_franchise_profiles_owner_user_id_fkey"
            columns: ["owner_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      system_settings: {
        Row: {
          id: string
          key: string
          organization_id: string | null
          updated_at: string
          updated_by: string | null
          value: Json
        }
        Insert: {
          id?: string
          key: string
          organization_id?: string | null
          updated_at?: string
          updated_by?: string | null
          value: Json
        }
        Update: {
          id?: string
          key?: string
          organization_id?: string | null
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Relationships: [
          {
            foreignKeyName: "system_settings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "system_settings_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tags: {
        Row: {
          color: string | null
          created_at: string
          id: string
          name: string
          organization_id: string
        }
        Insert: {
          color?: string | null
          created_at?: string
          id?: string
          name: string
          organization_id: string
        }
        Update: {
          color?: string | null
          created_at?: string
          id?: string
          name?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tags_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      webinar_attendance: {
        Row: {
          created_at: string
          duration_minutes: number | null
          id: string
          interest_marked: boolean
          joined_at: string | null
          left_at: string | null
          registration_id: string
        }
        Insert: {
          created_at?: string
          duration_minutes?: number | null
          id?: string
          interest_marked?: boolean
          joined_at?: string | null
          left_at?: string | null
          registration_id: string
        }
        Update: {
          created_at?: string
          duration_minutes?: number | null
          id?: string
          interest_marked?: boolean
          joined_at?: string | null
          left_at?: string | null
          registration_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "webinar_attendance_registration_id_fkey"
            columns: ["registration_id"]
            isOneToOne: false
            referencedRelation: "webinar_registrations"
            referencedColumns: ["id"]
          },
        ]
      }
      webinar_registrations: {
        Row: {
          assigned_at: string | null
          assigned_by: string | null
          attended_at: string | null
          id: string
          lead_id: string | null
          notes: string | null
          registered_at: string
          status: Database["public"]["Enums"]["registration_status"]
          updated_at: string
          webinar_id: string
        }
        Insert: {
          assigned_at?: string | null
          assigned_by?: string | null
          attended_at?: string | null
          id?: string
          lead_id?: string | null
          notes?: string | null
          registered_at?: string
          status?: Database["public"]["Enums"]["registration_status"]
          updated_at?: string
          webinar_id: string
        }
        Update: {
          assigned_at?: string | null
          assigned_by?: string | null
          attended_at?: string | null
          id?: string
          lead_id?: string | null
          notes?: string | null
          registered_at?: string
          status?: Database["public"]["Enums"]["registration_status"]
          updated_at?: string
          webinar_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "webinar_registrations_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webinar_registrations_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webinar_registrations_webinar_id_fkey"
            columns: ["webinar_id"]
            isOneToOne: false
            referencedRelation: "webinars"
            referencedColumns: ["id"]
          },
        ]
      }
      webinar_status_transitions: {
        Row: {
          from_status: Database["public"]["Enums"]["webinar_status"]
          to_status: Database["public"]["Enums"]["webinar_status"]
        }
        Insert: {
          from_status: Database["public"]["Enums"]["webinar_status"]
          to_status: Database["public"]["Enums"]["webinar_status"]
        }
        Update: {
          from_status?: Database["public"]["Enums"]["webinar_status"]
          to_status?: Database["public"]["Enums"]["webinar_status"]
        }
        Relationships: []
      }
      webinar_work_sessions: {
        Row: {
          associate_id: string
          ended_at: string | null
          id: string
          last_activity_at: string
          started_at: string
          status: Database["public"]["Enums"]["webinar_work_status"]
          webinar_id: string
        }
        Insert: {
          associate_id: string
          ended_at?: string | null
          id?: string
          last_activity_at?: string
          started_at?: string
          status?: Database["public"]["Enums"]["webinar_work_status"]
          webinar_id: string
        }
        Update: {
          associate_id?: string
          ended_at?: string | null
          id?: string
          last_activity_at?: string
          started_at?: string
          status?: Database["public"]["Enums"]["webinar_work_status"]
          webinar_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "webinar_work_sessions_associate_id_fkey"
            columns: ["associate_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webinar_work_sessions_webinar_id_fkey"
            columns: ["webinar_id"]
            isOneToOne: false
            referencedRelation: "webinars"
            referencedColumns: ["id"]
          },
        ]
      }
      webinars: {
        Row: {
          batch: string | null
          capacity: number | null
          cover_image_url: string | null
          created_at: string
          created_by: string | null
          description: string | null
          end_time: string | null
          id: string
          live_link: string | null
          mode: Database["public"]["Enums"]["webinar_mode"]
          organization_id: string
          platform: string | null
          published_at: string | null
          recording_url: string | null
          scheduled_date: string
          scheduled_time: string
          starting_notified: boolean
          status: Database["public"]["Enums"]["webinar_status"]
          timezone: string
          title: string
          topic: string | null
          updated_at: string
        }
        Insert: {
          batch?: string | null
          capacity?: number | null
          cover_image_url?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          end_time?: string | null
          id?: string
          live_link?: string | null
          mode?: Database["public"]["Enums"]["webinar_mode"]
          organization_id: string
          platform?: string | null
          published_at?: string | null
          recording_url?: string | null
          scheduled_date: string
          scheduled_time: string
          starting_notified?: boolean
          status?: Database["public"]["Enums"]["webinar_status"]
          timezone?: string
          title: string
          topic?: string | null
          updated_at?: string
        }
        Update: {
          batch?: string | null
          capacity?: number | null
          cover_image_url?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          end_time?: string | null
          id?: string
          live_link?: string | null
          mode?: Database["public"]["Enums"]["webinar_mode"]
          organization_id?: string
          platform?: string | null
          published_at?: string | null
          recording_url?: string | null
          scheduled_date?: string
          scheduled_time?: string
          starting_notified?: boolean
          status?: Database["public"]["Enums"]["webinar_status"]
          timezone?: string
          title?: string
          topic?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "webinars_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webinars_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      "Zinmatt Leads": {
        Row: {
          created_at: string
          id: number
        }
        Insert: {
          created_at?: string
          id?: number
        }
        Update: {
          created_at?: string
          id?: number
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_invitation: {
        Args: { p_token: string }
        Returns: {
          created_at: string
          id: string
          is_active: boolean
          org_unit_id: string | null
          organization_id: string
          role: Database["public"]["Enums"]["app_role"]
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "organization_members"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      add_lead_to_webinar: {
        Args: {
          p_lead_id: string
          p_status?: Database["public"]["Enums"]["registration_status"]
          p_webinar_id: string
        }
        Returns: Json
      }
      archive_webinar: {
        Args: { p_webinar_id: string }
        Returns: {
          batch: string | null
          capacity: number | null
          cover_image_url: string | null
          created_at: string
          created_by: string | null
          description: string | null
          end_time: string | null
          id: string
          live_link: string | null
          mode: Database["public"]["Enums"]["webinar_mode"]
          organization_id: string
          platform: string | null
          published_at: string | null
          recording_url: string | null
          scheduled_date: string
          scheduled_time: string
          starting_notified: boolean
          status: Database["public"]["Enums"]["webinar_status"]
          timezone: string
          title: string
          topic: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "webinars"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      assign_webinar_leads: {
        Args: {
          p_assigned_to: string
          p_lead_ids: string[]
          p_webinar_id: string
        }
        Returns: Json
      }
      bulk_add_lead_tag: {
        Args: { p_lead_ids: string[]; p_tag_id: string }
        Returns: Json
      }
      bulk_add_leads_to_webinar: {
        Args: { p_lead_ids: string[]; p_webinar_id: string }
        Returns: Json
      }
      bulk_add_to_call_queue: {
        Args: { p_call_list_id?: string; p_lead_ids: string[] }
        Returns: Json
      }
      bulk_assign_leads: {
        Args: { p_assigned_to: string; p_lead_ids: string[] }
        Returns: Json
      }
      bulk_assign_webinar: {
        Args: { p_lead_ids: string[]; p_webinar_id: string }
        Returns: Json
      }
      bulk_schedule_followup: {
        Args: {
          p_lead_ids: string[]
          p_priority?: Database["public"]["Enums"]["followup_priority"]
          p_reason: string
          p_scheduled_at: string
        }
        Returns: Json
      }
      bulk_update_lead_status: {
        Args: {
          p_lead_ids: string[]
          p_status: Database["public"]["Enums"]["lead_status"]
        }
        Returns: Json
      }
      bulk_update_lead_temperature: {
        Args: {
          p_lead_ids: string[]
          p_temperature: Database["public"]["Enums"]["lead_temperature"]
        }
        Returns: Json
      }
      cancel_lead_import: { Args: { p_import_id: string }; Returns: undefined }
      cancel_webinar: {
        Args: { p_reason?: string; p_webinar_id: string }
        Returns: {
          batch: string | null
          capacity: number | null
          cover_image_url: string | null
          created_at: string
          created_by: string | null
          description: string | null
          end_time: string | null
          id: string
          live_link: string | null
          mode: Database["public"]["Enums"]["webinar_mode"]
          organization_id: string
          platform: string | null
          published_at: string | null
          recording_url: string | null
          scheduled_date: string
          scheduled_time: string
          starting_notified: boolean
          status: Database["public"]["Enums"]["webinar_status"]
          timezone: string
          title: string
          topic: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "webinars"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      claim_unprocessed_events: {
        Args: { p_limit?: number }
        Returns: unknown[]
        SetofOptions: {
          from: "*"
          to: "event_log"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      commit_lead_import: { Args: { p_import_id: string }; Returns: Json }
      complete_webinar: {
        Args: { p_webinar_id: string }
        Returns: {
          batch: string | null
          capacity: number | null
          cover_image_url: string | null
          created_at: string
          created_by: string | null
          description: string | null
          end_time: string | null
          id: string
          live_link: string | null
          mode: Database["public"]["Enums"]["webinar_mode"]
          organization_id: string
          platform: string | null
          published_at: string | null
          recording_url: string | null
          scheduled_date: string
          scheduled_time: string
          starting_notified: boolean
          status: Database["public"]["Enums"]["webinar_status"]
          timezone: string
          title: string
          topic: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "webinars"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      convert_lead_to_student: {
        Args: {
          p_batch_id?: string
          p_course_fee?: number
          p_course_id: string
          p_installments?: Json
          p_lead_id: string
        }
        Returns: {
          associate_id: string | null
          created_at: string
          email: string | null
          id: string
          name: string
          notes: string | null
          org_unit_id: string | null
          organization_id: string
          phone: string
          source_lead_id: string | null
          status: Database["public"]["Enums"]["student_status"]
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "students"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_invitation: {
        Args: {
          p_email: string
          p_expires_in_days?: number
          p_org_unit_id?: string
          p_role: Database["public"]["Enums"]["app_role"]
        }
        Returns: {
          expires_at: string
          invitation_id: string
          token: string
        }[]
      }
      create_lead: {
        Args: {
          p_ad_id?: string
          p_ad_name?: string
          p_assigned_to?: string
          p_batch?: string
          p_campaign?: string
          p_campaign_id?: string
          p_email?: string
          p_force?: boolean
          p_name: string
          p_notes?: string
          p_org_unit_id?: string
          p_phone: string
          p_source_id?: string
          p_source_reference?: string
          p_status?: Database["public"]["Enums"]["lead_status"]
          p_tag_ids?: string[]
          p_temperature?: Database["public"]["Enums"]["lead_temperature"]
          p_webinar_id?: string
        }
        Returns: Json
      }
      create_lead_for_webinar: {
        Args: {
          p_campaign?: string
          p_email?: string
          p_name: string
          p_phone: string
          p_source_id?: string
          p_webinar_id: string
        }
        Returns: Json
      }
      create_lead_import: {
        Args: { p_filename: string; p_rows: Json }
        Returns: Json
      }
      create_webinar: {
        Args: {
          p_batch?: string
          p_capacity?: number
          p_cover_image_url?: string
          p_description?: string
          p_end_time?: string
          p_meeting_url?: string
          p_mode?: Database["public"]["Enums"]["webinar_mode"]
          p_platform?: string
          p_scheduled_date?: string
          p_start_time?: string
          p_timezone?: string
          p_title: string
          p_topic?: string
        }
        Returns: {
          batch: string | null
          capacity: number | null
          cover_image_url: string | null
          created_at: string
          created_by: string | null
          description: string | null
          end_time: string | null
          id: string
          live_link: string | null
          mode: Database["public"]["Enums"]["webinar_mode"]
          organization_id: string
          platform: string | null
          published_at: string | null
          recording_url: string | null
          scheduled_date: string
          scheduled_time: string
          starting_notified: boolean
          status: Database["public"]["Enums"]["webinar_status"]
          timezone: string
          title: string
          topic: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "webinars"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      duplicate_webinar: {
        Args: { p_webinar_id: string }
        Returns: {
          batch: string | null
          capacity: number | null
          cover_image_url: string | null
          created_at: string
          created_by: string | null
          description: string | null
          end_time: string | null
          id: string
          live_link: string | null
          mode: Database["public"]["Enums"]["webinar_mode"]
          organization_id: string
          platform: string | null
          published_at: string | null
          recording_url: string | null
          scheduled_date: string
          scheduled_time: string
          starting_notified: boolean
          status: Database["public"]["Enums"]["webinar_status"]
          timezone: string
          title: string
          topic: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "webinars"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      end_webinar_work: { Args: { p_webinar_id: string }; Returns: undefined }
      get_current_access: { Args: never; Returns: Json }
      get_webinar_analytics: { Args: { p_webinar_id: string }; Returns: Json }
      log_auth_event: { Args: { p_action: string }; Returns: undefined }
      pause_webinar_work: { Args: { p_webinar_id: string }; Returns: undefined }
      publish_webinar: {
        Args: { p_webinar_id: string }
        Returns: {
          batch: string | null
          capacity: number | null
          cover_image_url: string | null
          created_at: string
          created_by: string | null
          description: string | null
          end_time: string | null
          id: string
          live_link: string | null
          mode: Database["public"]["Enums"]["webinar_mode"]
          organization_id: string
          platform: string | null
          published_at: string | null
          recording_url: string | null
          scheduled_date: string
          scheduled_time: string
          starting_notified: boolean
          status: Database["public"]["Enums"]["webinar_status"]
          timezone: string
          title: string
          topic: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "webinars"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      reassign_lead: {
        Args: { p_lead_id: string; p_new_owner: string }
        Returns: undefined
      }
      record_payment: {
        Args: {
          p_amount: number
          p_installment_id?: string
          p_method: Database["public"]["Enums"]["payment_method"]
          p_reference?: string
          p_student_course_id: string
        }
        Returns: {
          amount: number
          created_at: string
          id: string
          installment_id: string | null
          method: Database["public"]["Enums"]["payment_method"]
          occurred_at: string
          recorded_by: string | null
          reference: string | null
          status: Database["public"]["Enums"]["payment_transaction_status"]
          student_course_id: string
        }
        SetofOptions: {
          from: "*"
          to: "payments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      remove_lead_from_webinar: {
        Args: { p_lead_id: string; p_webinar_id: string }
        Returns: undefined
      }
      revoke_invitation: {
        Args: { p_invitation_id: string }
        Returns: undefined
      }
      search_leads: {
        Args: {
          p_assigned_to?: string[]
          p_batch?: string
          p_community_joined?: boolean
          p_created_after?: string
          p_created_before?: string
          p_last_contacted_after?: string
          p_next_followup_before?: string
          p_page?: number
          p_page_size?: number
          p_query?: string
          p_sort?: string
          p_source_id?: string[]
          p_status?: Database["public"]["Enums"]["lead_status"][]
          p_tag_ids?: string[]
          p_temperature?: Database["public"]["Enums"]["lead_temperature"][]
          p_webinar_id?: string[]
        }
        Returns: Json
      }
      search_webinars: {
        Args: {
          p_batch?: string
          p_from_date?: string
          p_page?: number
          p_page_size?: number
          p_query?: string
          p_status?: Database["public"]["Enums"]["webinar_status"][]
          p_to_date?: string
        }
        Returns: Json
      }
      select_webinar: { Args: { p_webinar_id: string }; Returns: undefined }
      set_profile_status: {
        Args: {
          p_status: Database["public"]["Enums"]["profile_status"]
          p_user_id: string
        }
        Returns: undefined
      }
      start_webinar: {
        Args: { p_webinar_id: string }
        Returns: {
          batch: string | null
          capacity: number | null
          cover_image_url: string | null
          created_at: string
          created_by: string | null
          description: string | null
          end_time: string | null
          id: string
          live_link: string | null
          mode: Database["public"]["Enums"]["webinar_mode"]
          organization_id: string
          platform: string | null
          published_at: string | null
          recording_url: string | null
          scheduled_date: string
          scheduled_time: string
          starting_notified: boolean
          status: Database["public"]["Enums"]["webinar_status"]
          timezone: string
          title: string
          topic: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "webinars"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      start_webinar_work: {
        Args: { p_webinar_id: string }
        Returns: {
          associate_id: string
          ended_at: string | null
          id: string
          last_activity_at: string
          started_at: string
          status: Database["public"]["Enums"]["webinar_work_status"]
          webinar_id: string
        }
        SetofOptions: {
          from: "*"
          to: "webinar_work_sessions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      update_registration_status: {
        Args: {
          p_lead_id: string
          p_status: Database["public"]["Enums"]["registration_status"]
          p_webinar_id: string
        }
        Returns: {
          assigned_at: string | null
          assigned_by: string | null
          attended_at: string | null
          id: string
          lead_id: string | null
          notes: string | null
          registered_at: string
          status: Database["public"]["Enums"]["registration_status"]
          updated_at: string
          webinar_id: string
        }
        SetofOptions: {
          from: "*"
          to: "webinar_registrations"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      update_webinar: {
        Args: {
          p_batch?: string
          p_capacity?: number
          p_cover_image_url?: string
          p_description?: string
          p_end_time?: string
          p_meeting_url?: string
          p_mode?: Database["public"]["Enums"]["webinar_mode"]
          p_platform?: string
          p_scheduled_date?: string
          p_start_time?: string
          p_timezone?: string
          p_title?: string
          p_topic?: string
          p_webinar_id: string
        }
        Returns: {
          batch: string | null
          capacity: number | null
          cover_image_url: string | null
          created_at: string
          created_by: string | null
          description: string | null
          end_time: string | null
          id: string
          live_link: string | null
          mode: Database["public"]["Enums"]["webinar_mode"]
          organization_id: string
          platform: string | null
          published_at: string | null
          recording_url: string | null
          scheduled_date: string
          scheduled_time: string
          starting_notified: boolean
          status: Database["public"]["Enums"]["webinar_status"]
          timezone: string
          title: string
          topic: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "webinars"
          isOneToOne: true
          isSetofReturn: false
        }
      }
    }
    Enums: {
      app_role:
        | "super_admin"
        | "admin"
        | "franchise"
        | "sub_franchise"
        | "associate"
      bill_status: "draft" | "issued" | "paid" | "void"
      call_direction: "outbound" | "inbound"
      call_outcome:
        | "interested"
        | "call_back"
        | "not_interested"
        | "no_answer"
        | "wrong_number"
        | "converted"
      call_queue_status: "pending" | "in_progress" | "completed" | "skipped"
      commission_basis: "percentage" | "fixed_amount"
      commission_status: "pending" | "approved" | "paid" | "reversed"
      commission_trigger: "on_conversion" | "on_payment"
      followup_priority: "low" | "medium" | "high"
      followup_status: "pending" | "completed" | "overdue" | "cancelled"
      installment_status: "upcoming" | "due" | "paid" | "overdue" | "waived"
      invitation_status: "pending" | "accepted" | "expired" | "revoked"
      lead_import_row_status:
        | "pending"
        | "valid"
        | "invalid"
        | "duplicate"
        | "created"
      lead_import_status:
        | "uploaded"
        | "validating"
        | "ready"
        | "processing"
        | "completed"
        | "failed"
        | "cancelled"
      lead_status:
        | "new"
        | "community_joined"
        | "webinar_assigned"
        | "webinar_attended"
        | "contacted"
        | "interested"
        | "follow_up"
        | "payment_pending"
        | "converted"
        | "not_interested"
        | "no_answer"
        | "wrong_number"
        | "lost"
      lead_temperature: "hot" | "warm" | "cold"
      notification_channel: "in_app" | "email" | "sms" | "push" | "whatsapp"
      notification_status: "queued" | "sent" | "failed" | "read"
      org_node_type: "organization" | "franchise" | "sub_franchise"
      payment_method:
        | "online"
        | "cash"
        | "manual_emi"
        | "bank_transfer"
        | "upi"
        | "cheque"
      payment_plan_status: "active" | "completed" | "cancelled"
      payment_transaction_status:
        | "pending"
        | "paid"
        | "partial"
        | "overdue"
        | "refunded"
        | "failed"
      profile_status: "active" | "invited" | "suspended" | "deactivated"
      registration_status:
        | "invited"
        | "registered"
        | "confirmed"
        | "attended"
        | "no_show"
        | "cancelled"
      student_status: "active" | "completed" | "dropped" | "on_hold"
      webinar_mode: "online" | "offline"
      webinar_status:
        | "draft"
        | "published"
        | "upcoming"
        | "live"
        | "completed"
        | "cancelled"
        | "archived"
      webinar_work_status: "active" | "paused" | "ended"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      app_role: [
        "super_admin",
        "admin",
        "franchise",
        "sub_franchise",
        "associate",
      ],
      bill_status: ["draft", "issued", "paid", "void"],
      call_direction: ["outbound", "inbound"],
      call_outcome: [
        "interested",
        "call_back",
        "not_interested",
        "no_answer",
        "wrong_number",
        "converted",
      ],
      call_queue_status: ["pending", "in_progress", "completed", "skipped"],
      commission_basis: ["percentage", "fixed_amount"],
      commission_status: ["pending", "approved", "paid", "reversed"],
      commission_trigger: ["on_conversion", "on_payment"],
      followup_priority: ["low", "medium", "high"],
      followup_status: ["pending", "completed", "overdue", "cancelled"],
      installment_status: ["upcoming", "due", "paid", "overdue", "waived"],
      invitation_status: ["pending", "accepted", "expired", "revoked"],
      lead_import_row_status: [
        "pending",
        "valid",
        "invalid",
        "duplicate",
        "created",
      ],
      lead_import_status: [
        "uploaded",
        "validating",
        "ready",
        "processing",
        "completed",
        "failed",
        "cancelled",
      ],
      lead_status: [
        "new",
        "community_joined",
        "webinar_assigned",
        "webinar_attended",
        "contacted",
        "interested",
        "follow_up",
        "payment_pending",
        "converted",
        "not_interested",
        "no_answer",
        "wrong_number",
        "lost",
      ],
      lead_temperature: ["hot", "warm", "cold"],
      notification_channel: ["in_app", "email", "sms", "push", "whatsapp"],
      notification_status: ["queued", "sent", "failed", "read"],
      org_node_type: ["organization", "franchise", "sub_franchise"],
      payment_method: [
        "online",
        "cash",
        "manual_emi",
        "bank_transfer",
        "upi",
        "cheque",
      ],
      payment_plan_status: ["active", "completed", "cancelled"],
      payment_transaction_status: [
        "pending",
        "paid",
        "partial",
        "overdue",
        "refunded",
        "failed",
      ],
      profile_status: ["active", "invited", "suspended", "deactivated"],
      registration_status: [
        "invited",
        "registered",
        "confirmed",
        "attended",
        "no_show",
        "cancelled",
      ],
      student_status: ["active", "completed", "dropped", "on_hold"],
      webinar_mode: ["online", "offline"],
      webinar_status: [
        "draft",
        "published",
        "upcoming",
        "live",
        "completed",
        "cancelled",
        "archived",
      ],
      webinar_work_status: ["active", "paused", "ended"],
    },
  },
} as const
