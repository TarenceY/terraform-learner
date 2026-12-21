# Corpus score

**7 / 17 go through**

| Blocker | Snippets |
|---|---|
| remote module | 5 |
| count | 2 |
| other | 2 |
| data | 1 |

| Snippet | Result |
|---|---|
| ai-bastion | refused (main.tf line 17): `var.vpc_id` in the root module has no value. Give it a default, or set it in terraform.tfvars. |
| ai-ec2-ssh | refused (main.tf line 58): "vpc_id" on aws_security_group.ssh uses a data source (data.aws_vpc.default), which CloudVane can't look up. Write the value out, or create the resource yourself. |
| ai-public-private | goes through |
| ai-three-tier | refused (main.tf line 77): "count" on aws_subnet.web isn't supported yet. Write each copy out as its own resource. |
| ai-two-az | refused (main.tf line 48): "count" on aws_subnet.public isn't supported yet. Write each copy out as its own resource. |
| ai-vpc-web | goes through |
| learn-terraform-count | refused (main.tf line 17): `module.vpc` comes from the Terraform Registry, which CloudVane can't download. Copy the module's folder into your project and point `source` at it. |
| learn-terraform-dependencies | goes through |
| learn-terraform-for-each | refused (main.tf line 14): `module.vpc` comes from the Terraform Registry, which CloudVane can't download. Copy the module's folder into your project and point `source` at it. |
| learn-terraform-functions | goes through |
| learn-terraform-modules-create | refused (main.tf line 10): `module.vpc` comes from the Terraform Registry, which CloudVane can't download. Copy the module's folder into your project and point `source` at it. |
| learn-terraform-modules-use | refused (main.tf line 14): `module.vpc` comes from the Terraform Registry, which CloudVane can't download. Copy the module's folder into your project and point `source` at it. |
| learn-terraform-resources | goes through |
| learn-terraform-variables | refused (main.tf line 12): `module.vpc` comes from the Terraform Registry, which CloudVane can't download. Copy the module's folder into your project and point `source` at it. |
| provider-aws-eip | goes through |
| provider-aws-elb | goes through |
| provider-aws-two-tier | refused (main.tf line 20): "route_table_id" on aws_route.internet_access uses aws_vpc.default.main_route_table_id, which isn't supported yet. Write the value out literally. |
