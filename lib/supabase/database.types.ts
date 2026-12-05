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
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      editor_code_elements: {
        Row: { id: string; user_id: string; name: string; category: string; code: string; param_schema: Json; default_params: Json; default_duration_seconds: number; fonts: string[]; layout: string; created_at: string; updated_at: string }
        Insert: { id?: string; user_id: string; name: string; category?: string; code: string; param_schema?: Json; default_params?: Json; default_duration_seconds?: number; fonts?: string[]; layout?: string; created_at?: string; updated_at?: string }
        Update: { name?: string; category?: string; code?: string; param_schema?: Json; default_params?: Json; default_duration_seconds?: number; fonts?: string[]; layout?: string; updated_at?: string }
        Relationships: []
      }
      media: {
        Row: {
          id: string
          user_id: string
          project_id: string
          kind: string
          name: string
          storage_key: string
          content_type: string
          size_bytes: number
          width: number | null
          height: number | null
          duration_sec: number | null
          thumbnail_key: string | null
          contact_sheet_key: string | null
          transcript: Json | null
          transcript_status: string
          contact_sheet_status: string
          transcript_error: string | null
          contact_sheet_error: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id: string
          user_id: string
          project_id: string
          kind: string
          name: string
          storage_key: string
          content_type: string
          size_bytes: number
          width?: number | null
          height?: number | null
          duration_sec?: number | null
          thumbnail_key?: string | null
          contact_sheet_key?: string | null
          transcript?: Json | null
          transcript_status?: string
          contact_sheet_status?: string
          transcript_error?: string | null
          contact_sheet_error?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          name?: string
          width?: number | null
          height?: number | null
          duration_sec?: number | null
          thumbnail_key?: string | null
          contact_sheet_key?: string | null
          transcript?: Json | null
          transcript_status?: string
          contact_sheet_status?: string
          transcript_error?: string | null
          contact_sheet_error?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "media_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "editor_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      contact_messages: {
        Row: {
          body: string
          created_at: string
          email: string
          id: string
        }
        Insert: {
          body: string
          created_at?: string
          email: string
          id?: string
        }
        Update: {
          body?: string
          created_at?: string
          email?: string
          id?: string
        }
        Relationships: []
      }
      beta_registrations: {
        Row: { id: string; email: string; consented_at: string; created_at: string }
        Insert: { id?: string; email: string; consented_at?: string; created_at?: string }
        Update: { email?: string; consented_at?: string }
        Relationships: []
      }
      editor_projects: {
        Row: {
          created_at: string
          document: Json
          id: string
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          document?: Json
          id?: string
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          document?: Json
          id?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "editor_projects_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      editor_video_exports: {
        Row: {
          id: string
          project_id: string
          user_id: string
          snapshot_hash: string
          snapshot: Json
          status: string
          progress: number
          render_id: string | null
          output_bucket: string | null
          output_key: string | null
          error: string | null
          source_updated_at: string
          created_at: string
          updated_at: string
          credit_cost: number
          credit_status: string
        }
        Insert: {
          id?: string
          project_id: string
          user_id: string
          snapshot_hash: string
          snapshot: Json
          status?: string
          progress?: number
          render_id?: string | null
          output_bucket?: string | null
          output_key?: string | null
          error?: string | null
          source_updated_at: string
          credit_cost?: number
          credit_status?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          status?: string
          progress?: number
          render_id?: string | null
          output_bucket?: string | null
          output_key?: string | null
          error?: string | null
          credit_cost?: number
          updated_at?: string
          credit_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "editor_video_exports_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "editor_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "editor_video_exports_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      editor_export_credit_transactions: {
        Row: { id: string; export_id: string; user_id: string; credits: number; status: string; balance_after: number; created_at: string; settled_at: string | null }
        Insert: { id?: string; export_id: string; user_id: string; credits?: number; status?: string; balance_after: number; created_at?: string; settled_at?: string | null }
        Update: { status?: string; balance_after?: number; settled_at?: string | null }
        Relationships: [
          {
            foreignKeyName: "editor_export_credit_transactions_export_id_fkey"
            columns: ["export_id"]
            isOneToOne: true
            referencedRelation: "editor_video_exports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "editor_export_credit_transactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_transactions: {
        Row: {
          balance_after: number
          created_at: string
          credits: number
          generation_type: string
          id: string
          project_id: string
          run_id: string
          settled_at: string | null
          status: string
          user_id: string
        }
        Insert: {
          balance_after: number
          created_at?: string
          credits: number
          generation_type: string
          id?: string
          project_id: string
          run_id: string
          settled_at?: string | null
          status?: string
          user_id: string
        }
        Update: {
          balance_after?: number
          created_at?: string
          credits?: number
          generation_type?: string
          id?: string
          project_id?: string
          run_id?: string
          settled_at?: string | null
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_transactions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_transactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          display_name: string
          id: string
        }
        Insert: {
          display_name: string
          id: string
        }
        Update: {
          display_name?: string
          id?: string
        }
        Relationships: []
      }
      project_generations: {
        Row: {
          attempt: number
          brief: Json | null
          composition_code: string | null
          credit_cost: number
          error: string | null
          progress: number
          project_id: string
          request_prompt: string | null
          request_type: string
          run_id: string
          status: string
          theme: Json | null
          video_engine: string
          updated_at: string
        }
        Insert: {
          attempt?: number
          brief?: Json | null
          composition_code?: string | null
          credit_cost?: number
          error?: string | null
          progress?: number
          project_id: string
          request_prompt?: string | null
          request_type?: string
          run_id?: string
          status?: string
          theme?: Json | null
          video_engine?: string
          updated_at?: string
        }
        Update: {
          attempt?: number
          brief?: Json | null
          composition_code?: string | null
          credit_cost?: number
          error?: string | null
          progress?: number
          project_id?: string
          request_prompt?: string | null
          request_type?: string
          run_id?: string
          status?: string
          theme?: Json | null
          video_engine?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_generations_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_video_versions: {
        Row: {
          run_id: string
          project_id: string
          brief: Json | null
          theme: Json | null
          composition_code: string
          request_prompt: string | null
          completed_at: string
          video_engine: string
        }
        Insert: {
          run_id: string
          project_id: string
          brief?: Json | null
          theme?: Json | null
          composition_code: string
          request_prompt?: string | null
          completed_at?: string
          video_engine?: string
        }
        Update: {
          run_id?: string
          project_id?: string
          brief?: Json | null
          theme?: Json | null
          composition_code?: string
          request_prompt?: string | null
          completed_at?: string
          video_engine?: string
        }
        Relationships: [{
          foreignKeyName: "project_video_versions_project_id_fkey"
          columns: ["project_id"]
          isOneToOne: false
          referencedRelation: "projects"
          referencedColumns: ["id"]
        }]
      }
      project_video_exports: {
        Row: {
          id: string
          project_id: string
          owner_id: string
          run_id: string
          status: string
          progress: number
          render_id: string | null
          output_bucket: string | null
          output_key: string | null
          error: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          project_id: string
          owner_id: string
          run_id: string
          status?: string
          progress?: number
          render_id?: string | null
          output_bucket?: string | null
          output_key?: string | null
          error?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          project_id?: string
          owner_id?: string
          run_id?: string
          status?: string
          progress?: number
          render_id?: string | null
          output_bucket?: string | null
          output_key?: string | null
          error?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_video_exports_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_video_exports_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "project_video_versions"
            referencedColumns: ["run_id"]
          },
        ]
      }
      subscription_credit_grants: {
        Row: {
          id: string
          user_id: string
          source_key: string
          plan_slug: string
          credits: number
          balance_after: number
          period_start: string
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          source_key: string
          plan_slug: string
          credits: number
          balance_after: number
          period_start: string
          created_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          source_key?: string
          plan_slug?: string
          credits?: number
          balance_after?: number
          period_start?: string
          created_at?: string
        }
        Relationships: [{
          foreignKeyName: "subscription_credit_grants_user_id_fkey"
          columns: ["user_id"]
          isOneToOne: false
          referencedRelation: "users"
          referencedColumns: ["id"]
        }]
      }
      project_messages: {
        Row: {
          content: string
          created_at: string
          id: string
          project_id: string
          role: string
        }
        Insert: {
          content: string
          created_at?: string
          id?: string
          project_id: string
          role: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          project_id?: string
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_messages_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          art: Database["public"]["Enums"]["artwork"]
          collection_position: number | null
          created_at: string
          hue: number
          id: string
          owner_id: string | null
          prompt: string
          ratio: string
          seconds: number
          shared: boolean
          title: string
          theme_config: Json | null
          video_engine: string
          user_id: string | null
        }
        Insert: {
          art: Database["public"]["Enums"]["artwork"]
          collection_position?: number | null
          created_at?: string
          hue?: number
          id?: string
          owner_id?: string | null
          prompt: string
          ratio: string
          seconds: number
          shared?: boolean
          title: string
          theme_config?: Json | null
          video_engine?: string
          user_id?: string | null
        }
        Update: {
          art?: Database["public"]["Enums"]["artwork"]
          collection_position?: number | null
          created_at?: string
          hue?: number
          id?: string
          owner_id?: string | null
          prompt?: string
          ratio?: string
          seconds?: number
          shared?: boolean
          title?: string
          theme_config?: Json | null
          video_engine?: string
          user_id?: string | null
        }
        Relationships: []
      }
      users: {
        Row: {
          created_at: string
          credit: number
          email: string | null
          full_name: string | null
          id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          credit?: number
          email?: string | null
          full_name?: string | null
          id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          credit?: number
          email?: string | null
          full_name?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      grant_subscription_credits: {
        Args: {
          target_user: string
          source_key_value: string
          plan_slug_value: string
          credit_amount: number
          billing_period_start: string
        }
        Returns: number
      }
      complete_project_generation: {
        Args: { source_code: string; source_engine: string; target: string; target_run: string }
        Returns: boolean
      }
      fail_project_generation: {
        Args: { failure_message: string; target: string; target_run: string }
        Returns: boolean
      }
      queue_project_generation: {
        Args: {
          actor_id?: string
          requested_prompt?: string
          retry_requested?: boolean
          target: string
        }
        Returns: {
          attempt: number
          brief: Json | null
          composition_code: string | null
          credit_cost: number
          error: string | null
          progress: number
          project_id: string
          request_prompt: string | null
          request_type: string
          run_id: string
          status: string
          theme: Json | null
          video_engine: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "project_generations"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      reserve_editor_video_export: {
        Args: { requested_export_id: string; target_project_id: string; target_user_id: string; target_snapshot_hash: string; target_snapshot: Json; target_source_updated_at: string }
        Returns: Database["public"]["Tables"]["editor_video_exports"]["Row"][]
        SetofOptions: { from: "*"; to: "editor_video_exports"; isOneToOne: false; isSetofReturn: true }
      }
      complete_editor_video_export: {
        Args: { target_export_id: string; target_user_id: string; completed_render_id: string; completed_bucket: string; completed_key: string }
        Returns: boolean
      }
      refund_editor_video_export: {
        Args: { target_export_id: string; failure_message: string }
        Returns: boolean
      }
        cancel_editor_video_export: {
          Args: { target_export_id: string }
          Returns: boolean
        }
    }
    Enums: {
      artwork: "ember" | "chrome" | "terrain" | "tide"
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
  public: {
    Enums: {
      artwork: ["ember", "chrome", "terrain", "tide"],
    },
  },
} as const
