"""Every setting and block each drawn resource type takes.

Written by tools/aws_settings.py from the AWS provider's own schema. Don't
edit it by hand: that file says how to refresh it.

For each type, the settings by where they go: "" is directly in the resource,
"root_block_device" is inside that block, and a dot is a block inside a block.
A rule such as `ingress` is in both, since it can be a block or a list. A
setting that is valid in any provider version read is here. Left out:
settings only AWS can fill in, and `timeouts`, which is never checked.

SHAPES has the settings that take a list or a map, by their full path, such as
"ingress.cidr_blocks". Every other setting takes one value.
"""

PROVIDERS = ["3.0.0", "3.76.1", "4.0.0", "4.67.0", "5.0.0", "5.100.0", "6.0.0", "6.75.0"]

SETTINGS = {
    "aws_default_route_table": {
        "": frozenset("""
            default_route_table_id id propagating_vgws region route tags tags_all
        """.split()),
        "route": frozenset("""
            cidr_block core_network_arn destination_prefix_list_id egress_only_gateway_id gateway_id
            instance_id ipv6_cidr_block nat_gateway_id network_interface_id transit_gateway_id
            vpc_endpoint_id vpc_peering_connection_id
        """.split()),
    },
    "aws_eip": {
        "": frozenset("""
            address associate_with_private_ip customer_owned_ipv4_pool domain id instance
            ipam_pool_id network_border_group network_interface public_ipv4_pool region tags
            tags_all vpc
        """.split()),
    },
    "aws_eip_association": {
        "": frozenset("""
            allocation_id allow_reassociation id instance_id network_interface_id private_ip_address
            public_ip region
        """.split()),
    },
    "aws_instance": {
        "": frozenset("""
            ami associate_public_ip_address availability_zone cpu_core_count cpu_threads_per_core
            disable_api_stop disable_api_termination ebs_optimized enable_primary_ipv6 force_destroy
            get_password_data hibernation host_id host_resource_group_arn iam_instance_profile id
            instance_initiated_shutdown_behavior instance_type ipv6_address_count ipv6_addresses
            key_name monitoring placement_group placement_group_id placement_partition_number
            private_ip region secondary_private_ips security_groups source_dest_check subnet_id tags
            tags_all tenancy user_data user_data_base64 user_data_replace_on_change volume_tags
            vpc_security_group_ids
        """.split()),
        "capacity_reservation_specification": frozenset("""
            capacity_reservation_preference
        """.split()),
        "capacity_reservation_specification.capacity_reservation_target": frozenset("""
            capacity_reservation_id capacity_reservation_resource_group_arn
        """.split()),
        "cpu_options": frozenset("""
            amd_sev_snp core_count nested_virtualization threads_per_core
        """.split()),
        "credit_specification": frozenset("""
            cpu_credits
        """.split()),
        "ebs_block_device": frozenset("""
            delete_on_termination device_name encrypted iops kms_key_id snapshot_id tags tags_all
            throughput volume_size volume_type
        """.split()),
        "enclave_options": frozenset("""
            enabled
        """.split()),
        "ephemeral_block_device": frozenset("""
            device_name no_device virtual_name
        """.split()),
        "instance_market_options": frozenset("""
            market_type
        """.split()),
        "instance_market_options.spot_options": frozenset("""
            instance_interruption_behavior max_price spot_instance_type valid_until
        """.split()),
        "launch_template": frozenset("""
            id name version
        """.split()),
        "maintenance_options": frozenset("""
            auto_recovery
        """.split()),
        "metadata_options": frozenset("""
            http_endpoint http_protocol_ipv6 http_put_response_hop_limit http_tokens
            instance_metadata_tags
        """.split()),
        "network_interface": frozenset("""
            delete_on_termination device_index network_card_index network_interface_id
        """.split()),
        "primary_network_interface": frozenset("""
            network_interface_id
        """.split()),
        "private_dns_name_options": frozenset("""
            enable_resource_name_dns_a_record enable_resource_name_dns_aaaa_record hostname_type
        """.split()),
        "root_block_device": frozenset("""
            delete_on_termination encrypted iops kms_key_id tags tags_all throughput volume_size
            volume_type
        """.split()),
        "secondary_network_interface": frozenset("""
            delete_on_termination device_index interface_type network_card_index
            private_ip_address_count secondary_subnet_id
        """.split()),
    },
    "aws_internet_gateway": {
        "": frozenset("""
            id region tags tags_all vpc_id
        """.split()),
    },
    "aws_internet_gateway_attachment": {
        "": frozenset("""
            id internet_gateway_id region vpc_id
        """.split()),
    },
    "aws_main_route_table_association": {
        "": frozenset("""
            id region route_table_id vpc_id
        """.split()),
    },
    "aws_nat_gateway": {
        "": frozenset("""
            allocation_id availability_mode connectivity_type id private_ip region
            secondary_allocation_ids secondary_private_ip_address_count
            secondary_private_ip_addresses subnet_id tags tags_all vpc_id
        """.split()),
        "availability_zone_address": frozenset("""
            allocation_ids availability_zone availability_zone_id
        """.split()),
    },
    "aws_network_acl": {
        "": frozenset("""
            egress id ingress region subnet_ids tags tags_all vpc_id
        """.split()),
        "egress": frozenset("""
            action cidr_block from_port icmp_code icmp_type ipv6_cidr_block protocol rule_no to_port
        """.split()),
        "ingress": frozenset("""
            action cidr_block from_port icmp_code icmp_type ipv6_cidr_block protocol rule_no to_port
        """.split()),
    },
    "aws_network_acl_association": {
        "": frozenset("""
            id network_acl_id region subnet_id
        """.split()),
    },
    "aws_network_acl_rule": {
        "": frozenset("""
            cidr_block egress from_port icmp_code icmp_type id ipv6_cidr_block network_acl_id
            protocol region rule_action rule_number to_port
        """.split()),
    },
    "aws_route": {
        "": frozenset("""
            carrier_gateway_id core_network_arn destination_cidr_block destination_ipv6_cidr_block
            destination_prefix_list_id egress_only_gateway_id gateway_id id instance_id
            local_gateway_id nat_gateway_id network_interface_id odb_network_arn region
            route_table_id transit_gateway_id vpc_endpoint_id vpc_peering_connection_id
        """.split()),
    },
    "aws_route_table": {
        "": frozenset("""
            id propagating_vgws region route tags tags_all vpc_id
        """.split()),
        "route": frozenset("""
            carrier_gateway_id cidr_block core_network_arn destination_prefix_list_id
            egress_only_gateway_id gateway_id instance_id ipv6_cidr_block local_gateway_id
            nat_gateway_id network_interface_id odb_network_arn transit_gateway_id vpc_endpoint_id
            vpc_peering_connection_id
        """.split()),
    },
    "aws_route_table_association": {
        "": frozenset("""
            gateway_id id region route_table_id subnet_id
        """.split()),
    },
    "aws_security_group": {
        "": frozenset("""
            description egress id ingress name name_prefix region revoke_rules_on_delete tags
            tags_all vpc_id
        """.split()),
        "egress": frozenset("""
            cidr_blocks description from_port ipv6_cidr_blocks prefix_list_ids protocol
            security_groups self to_port
        """.split()),
        "ingress": frozenset("""
            cidr_blocks description from_port ipv6_cidr_blocks prefix_list_ids protocol
            security_groups self to_port
        """.split()),
    },
    "aws_security_group_rule": {
        "": frozenset("""
            cidr_blocks description from_port id ipv6_cidr_blocks prefix_list_ids protocol region
            security_group_id self source_security_group_id to_port type
        """.split()),
    },
    "aws_subnet": {
        "": frozenset("""
            assign_ipv6_address_on_creation availability_zone availability_zone_id cidr_block
            customer_owned_ipv4_pool enable_dns64 enable_lni_at_device_index
            enable_resource_name_dns_a_record_on_launch
            enable_resource_name_dns_aaaa_record_on_launch id ipv4_ipam_pool_id ipv4_netmask_length
            ipv6_cidr_block ipv6_ipam_pool_id ipv6_native ipv6_netmask_length
            map_customer_owned_ip_on_launch map_public_ip_on_launch outpost_arn
            private_dns_hostname_type_on_launch region tags tags_all vpc_id
        """.split()),
    },
    "aws_vpc": {
        "": frozenset("""
            assign_generated_ipv6_cidr_block cidr_block enable_classiclink
            enable_classiclink_dns_support enable_dns_hostnames enable_dns_support
            enable_network_address_usage_metrics id instance_tenancy ipv4_ipam_pool_id
            ipv4_netmask_length ipv6_cidr_block ipv6_cidr_block_network_border_group
            ipv6_ipam_pool_id ipv6_netmask_length region tags tags_all
        """.split()),
    },
    "aws_vpc_security_group_egress_rule": {
        "": frozenset("""
            cidr_ipv4 cidr_ipv6 description from_port ip_protocol prefix_list_id
            referenced_security_group_id region security_group_id tags to_port
        """.split()),
    },
    "aws_vpc_security_group_ingress_rule": {
        "": frozenset("""
            cidr_ipv4 cidr_ipv6 description from_port ip_protocol prefix_list_id
            referenced_security_group_id region security_group_id tags to_port
        """.split()),
    },
}

SHAPES = {
    "aws_default_route_table": {
        "list": frozenset("""
            propagating_vgws route
        """.split()),
        "map": frozenset("""
            tags tags_all
        """.split()),
    },
    "aws_eip": {
        "list": frozenset(),
        "map": frozenset("""
            tags tags_all
        """.split()),
    },
    "aws_eip_association": {
        "list": frozenset(),
        "map": frozenset(),
    },
    "aws_instance": {
        "list": frozenset("""
            ipv6_addresses secondary_private_ips security_groups vpc_security_group_ids
        """.split()),
        "map": frozenset("""
            ebs_block_device.tags ebs_block_device.tags_all root_block_device.tags
            root_block_device.tags_all tags tags_all volume_tags
        """.split()),
    },
    "aws_internet_gateway": {
        "list": frozenset(),
        "map": frozenset("""
            tags tags_all
        """.split()),
    },
    "aws_internet_gateway_attachment": {
        "list": frozenset(),
        "map": frozenset(),
    },
    "aws_main_route_table_association": {
        "list": frozenset(),
        "map": frozenset(),
    },
    "aws_nat_gateway": {
        "list": frozenset("""
            availability_zone_address.allocation_ids secondary_allocation_ids
            secondary_private_ip_addresses
        """.split()),
        "map": frozenset("""
            tags tags_all
        """.split()),
    },
    "aws_network_acl": {
        "list": frozenset("""
            egress ingress subnet_ids
        """.split()),
        "map": frozenset("""
            tags tags_all
        """.split()),
    },
    "aws_network_acl_association": {
        "list": frozenset(),
        "map": frozenset(),
    },
    "aws_network_acl_rule": {
        "list": frozenset(),
        "map": frozenset(),
    },
    "aws_route": {
        "list": frozenset(),
        "map": frozenset(),
    },
    "aws_route_table": {
        "list": frozenset("""
            propagating_vgws route
        """.split()),
        "map": frozenset("""
            tags tags_all
        """.split()),
    },
    "aws_route_table_association": {
        "list": frozenset(),
        "map": frozenset(),
    },
    "aws_security_group": {
        "list": frozenset("""
            egress egress.cidr_blocks egress.ipv6_cidr_blocks egress.prefix_list_ids
            egress.security_groups ingress ingress.cidr_blocks ingress.ipv6_cidr_blocks
            ingress.prefix_list_ids ingress.security_groups
        """.split()),
        "map": frozenset("""
            tags tags_all
        """.split()),
    },
    "aws_security_group_rule": {
        "list": frozenset("""
            cidr_blocks ipv6_cidr_blocks prefix_list_ids
        """.split()),
        "map": frozenset(),
    },
    "aws_subnet": {
        "list": frozenset(),
        "map": frozenset("""
            tags tags_all
        """.split()),
    },
    "aws_vpc": {
        "list": frozenset(),
        "map": frozenset("""
            tags tags_all
        """.split()),
    },
    "aws_vpc_security_group_egress_rule": {
        "list": frozenset(),
        "map": frozenset("""
            tags
        """.split()),
    },
    "aws_vpc_security_group_ingress_rule": {
        "list": frozenset(),
        "map": frozenset("""
            tags
        """.split()),
    },
}
